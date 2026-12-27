import type { GiftSceneRenderer } from '../renderer/gift-scene-renderer.js';

export interface VideoExportFormat {
  readonly mimeType: string;
  readonly extension: 'mp4' | 'webm';
}

export interface ExportSceneVideoOptions {
  readonly renderer: GiftSceneRenderer;
  readonly fps?: number;
  readonly videoBitsPerSecond?: number;
  readonly onProgress?: (ratio: number) => void;
  readonly signal?: AbortSignal;
}

export interface ExportSceneVideoResult {
  readonly blob: Blob;
  readonly mimeType: string;
  readonly extension: 'mp4' | 'webm';
}

export function pickSupportedVideoMimeType(): VideoExportFormat | null {
  if (typeof MediaRecorder === 'undefined') {
    return null;
  }
  const candidates: readonly VideoExportFormat[] = [
    { mimeType: 'video/mp4;codecs=avc1.42E01E', extension: 'mp4' },
    { mimeType: 'video/mp4', extension: 'mp4' },
    { mimeType: 'video/webm;codecs=vp9', extension: 'webm' },
    { mimeType: 'video/webm;codecs=vp8', extension: 'webm' },
    { mimeType: 'video/webm', extension: 'webm' },
  ];

  for (const candidate of candidates) {
    if (MediaRecorder.isTypeSupported(candidate.mimeType)) {
      return candidate;
    }
  }
  return null;
}

export async function captureSceneSnapshot(renderer: GiftSceneRenderer): Promise<Blob> {
  const canvas = renderer.getOutputCanvas();
  if (canvas === null) {
    throw new Error('Renderer is not mounted');
  }
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob === null) {
        reject(new Error('Failed to capture PNG snapshot'));
        return;
      }
      resolve(blob);
    }, 'image/png');
  });
}

export async function exportSceneVideo(
  options: ExportSceneVideoOptions,
): Promise<ExportSceneVideoResult> {
  const format = pickSupportedVideoMimeType();
  if (format === null) {
    throw new Error('Browser does not support MediaRecorder video export');
  }

  const canvas = options.renderer.getOutputCanvas();
  if (canvas === null) {
    throw new Error('Renderer is not mounted');
  }

  const fps = options.fps ?? 30;
  const durationSeconds = options.renderer.getSnapshot().totalDurationSeconds;
  const stream = canvas.captureStream(fps);
  const recorder = new MediaRecorder(stream, {
    mimeType: format.mimeType,
    videoBitsPerSecond: options.videoBitsPerSecond ?? 5_000_000,
  });

  const chunks: Blob[] = [];
  recorder.ondataavailable = (event: BlobEvent) => {
    if (event.data.size > 0) {
      chunks.push(event.data);
    }
  };

  return new Promise<ExportSceneVideoResult>((resolve, reject) => {
    let aborted = false;
    const onAbort = (): void => {
      aborted = true;
      if (recorder.state !== 'inactive') {
        recorder.stop();
      }
      for (const track of stream.getTracks()) {
        track.stop();
      }
      reject(new Error('Video export aborted'));
    };

    options.signal?.addEventListener('abort', onAbort, { once: true });

    recorder.onerror = () => {
      options.signal?.removeEventListener('abort', onAbort);
      for (const track of stream.getTracks()) {
        track.stop();
      }
      reject(new Error('MediaRecorder failed while recording scene'));
    };

    recorder.onstop = () => {
      options.signal?.removeEventListener('abort', onAbort);
      for (const track of stream.getTracks()) {
        track.stop();
      }
      if (aborted) return;
      resolve({
        blob: new Blob(chunks, { type: format.mimeType }),
        mimeType: format.mimeType,
        extension: format.extension,
      });
    };

    options.renderer.pause();
    options.renderer.reset();
    options.renderer.triggerSealOpen();
    recorder.start(200);

    const frameStep = 1 / fps;
    let current = 0;

    const tick = (): void => {
      if (aborted) return;
      options.renderer.seek(current);
      options.onProgress?.(Math.min(1, current / Math.max(0.1, durationSeconds)));

      if (current >= durationSeconds) {
        recorder.stop();
        return;
      }
      current += frameStep;
      setTimeout(tick, Math.round(1000 / fps));
    };

    tick();
  });
}
