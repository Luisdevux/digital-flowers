import { spotifyTrackIdSchema } from '@digital-flowers/domain';
import type { RefObject } from 'react';
import { useEffect, useRef, useState } from 'react';
import { webConfig } from '../core/config';

interface SpotifyEmbedController {
  loadUri: (uri: string, preferVideo?: boolean, startAt?: number) => void;
  play: () => void;
  pause: () => void;
  resume?: () => void;
  seek: (seconds: number) => void;
  addListener?: (event: string, cb: (e: { data?: unknown }) => void) => void;
  destroy?: () => void;
}

interface SpotifyIFrameAPI {
  createController: (
    element: HTMLElement,
    options: { uri: string; width: string | number; height: number; theme?: string },
    callback: (controller: SpotifyEmbedController) => void,
  ) => void;
}

interface SpotifyWindow extends Window {
  onSpotifyIframeApiReady?: (api: SpotifyIFrameAPI) => void;
  __spotifyIFrameApi?: SpotifyIFrameAPI;
}

export interface SpotifyEmbedHandle {
  readonly playFromStart: () => void;
  readonly pause: () => void;
}

export interface SpotifyEmbedProps {
  readonly trackId: string;
  readonly startAtSeconds?: number;
  readonly compact?: boolean;
  readonly directIframeOnly?: boolean;
  readonly className?: string;
  readonly controllerRef?: RefObject<SpotifyEmbedHandle | null>;
}

let apiLoaderPromise: Promise<SpotifyIFrameAPI> | null = null;

function loadSpotifyIFrameApi(origin: string): Promise<SpotifyIFrameAPI> {
  const win = window as SpotifyWindow;
  if (win.__spotifyIFrameApi !== undefined) {
    return Promise.resolve(win.__spotifyIFrameApi);
  }
  if (apiLoaderPromise !== null) {
    return apiLoaderPromise;
  }

  apiLoaderPromise = new Promise<SpotifyIFrameAPI>((resolve, reject) => {
    let settled = false;
    const timeoutId = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        apiLoaderPromise = null;
        reject(new Error('Spotify IFrame API timed out'));
      }
    }, 3000);

    const prevCallback = win.onSpotifyIframeApiReady;
    win.onSpotifyIframeApiReady = (api: SpotifyIFrameAPI) => {
      win.__spotifyIFrameApi = api;
      prevCallback?.(api);
      if (!settled) {
        settled = true;
        window.clearTimeout(timeoutId);
        resolve(api);
      }
    };

    const existingScript = document.querySelector<HTMLScriptElement>(
      `script[data-spotify-iframe-api="true"]`,
    );
    if (existingScript === null) {
      const script = document.createElement('script');
      script.src = `${origin}/embed/iframe-api/v1`;
      script.async = true;
      script.dataset['spotifyIframeApi'] = 'true';
      script.onerror = () => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timeoutId);
          apiLoaderPromise = null;
          reject(new Error('Failed to load Spotify IFrame API'));
        }
      };
      document.head.appendChild(script);
    }
  });

  return apiLoaderPromise;
}

export function formatSeconds(seconds: number): string {
  const clamped = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function SpotifyEmbed({
  trackId,
  startAtSeconds = 0,
  compact = true,
  directIframeOnly = false,
  className = '',
  controllerRef,
}: SpotifyEmbedProps) {
  const isValidTrack = spotifyTrackIdSchema.safeParse(trackId).success;
  const safeStart = Number.isFinite(startAtSeconds) ? Math.max(0, Math.floor(startAtSeconds)) : 0;
  const height = compact ? 80 : 152;

  const hostRef = useRef<HTMLDivElement | null>(null);
  const ctrlRef = useRef<SpotifyEmbedController | null>(null);
  const pendingPlayRef = useRef(false);
  const pendingSeekAppliedRef = useRef(false);
  const latestStartRef = useRef(safeStart);
  const loadedTrackRef = useRef<string | null>(null);
  const loadedStartRef = useRef<number>(safeStart);
  const [apiFailed, setApiFailed] = useState(directIframeOnly);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    latestStartRef.current = safeStart;
  }, [safeStart]);

  useEffect(() => {
    if (controllerRef === undefined) return;
    controllerRef.current = {
      playFromStart: () => {
        const ctrl = ctrlRef.current;
        const targetStart = latestStartRef.current;
        pendingSeekAppliedRef.current = false;
        if (ctrl !== null) {
          if (targetStart > 0) {
            ctrl.seek(targetStart);
          }
          ctrl.play();
        } else {
          pendingPlayRef.current = true;
        }
      },
      pause: () => {
        pendingPlayRef.current = false;
        ctrlRef.current?.pause();
      },
    };
    return () => {
      controllerRef.current = null;
    };
  }, [controllerRef]);

  useEffect(() => {
    if (!isValidTrack || apiFailed) return;
    const host = hostRef.current;
    if (host === null) return;

    const uri = `spotify:track:${trackId}`;

    // Reuse existing controller when track or timestamp updates
    if (ctrlRef.current !== null) {
      if (loadedTrackRef.current !== trackId || loadedStartRef.current !== safeStart) {
        loadedTrackRef.current = trackId;
        loadedStartRef.current = safeStart;
        ctrlRef.current.loadUri(uri, false, safeStart);
      }
      return;
    }

    let cancelled = false;
    loadSpotifyIFrameApi(webConfig.spotifyEmbedOrigin)
      .then((api) => {
        if (cancelled) return;
        const mountNode = document.createElement('div');
        host.replaceChildren(mountNode);
        loadedTrackRef.current = trackId;
        loadedStartRef.current = safeStart;

        api.createController(
          mountNode,
          { uri, width: '100%', height, theme: '0' },
          (controller) => {
            if (cancelled) {
              controller.destroy?.();
              return;
            }
            const iframe = mountNode.querySelector('iframe');
            if (iframe !== null) {
              iframe.setAttribute('scrolling', 'no');
              iframe.style.width = '100%';
              iframe.style.height = `${height}px`;
              iframe.style.border = '0';
              iframe.style.display = 'block';
            }
            ctrlRef.current = controller;
            setReady(true);

            const tryTriggerPendingPlay = (): void => {
              if (!pendingPlayRef.current) return;
              pendingPlayRef.current = false;
              const targetStart = latestStartRef.current;
              if (targetStart > 0) {
                controller.seek(targetStart);
              }
              controller.play();
            };

            controller.addListener?.('ready', () => {
              if (pendingPlayRef.current) {
                tryTriggerPendingPlay();
              } else if (latestStartRef.current > 0) {
                controller.seek(latestStartRef.current);
              }
            });

            controller.addListener?.('playback_started', () => {
              const targetStart = latestStartRef.current;
              if (targetStart > 0 && !pendingSeekAppliedRef.current) {
                pendingSeekAppliedRef.current = true;
                controller.seek(targetStart);
              }
            });

            if (pendingPlayRef.current) {
              tryTriggerPendingPlay();
            } else if (safeStart > 0) {
              controller.seek(safeStart);
            }
          },
        );
      })
      .catch(() => {
        if (!cancelled) {
          setApiFailed(true);
        }
      });

    return () => {
      cancelled = true;
      ctrlRef.current?.destroy?.();
      ctrlRef.current = null;
      loadedTrackRef.current = null;
    };
  }, [isValidTrack, apiFailed, trackId, height]);

  if (!isValidTrack) {
    return null;
  }

  if (apiFailed || directIframeOnly) {
    const startParam = safeStart > 0 ? `&t=${safeStart}` : '';
    const embedSrc = `${webConfig.spotifyEmbedOrigin}/embed/track/${trackId}?utm_source=generator&theme=0${startParam}`;
    return (
      <div
        style={{ minHeight: height, height }}
        className={`relative w-full overflow-hidden rounded-xl border border-[#2c2026] bg-[#120c10] ${className}`}
      >
        {!ready && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center font-mono text-[10px] text-[#9f868f]">
            Carregando player do Spotify...
          </div>
        )}
        <iframe
          key={`${trackId}-${safeStart}`}
          title="Spotify Player"
          src={embedSrc}
          width="100%"
          height={height}
          onLoad={() => {
            setReady(true);
          }}
          allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
          loading="eager"
          referrerPolicy="strict-origin-when-cross-origin"
          className="relative z-10 block h-full w-full border-0"
        />
      </div>
    );
  }

  return (
    <div
      style={{ minHeight: height, height }}
      className={`relative w-full overflow-hidden rounded-xl border border-[#2c2026] bg-[#120c10] [&_iframe]:block [&_iframe]:h-full [&_iframe]:w-full [&_iframe]:border-0 ${className}`}
    >
      {!ready && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center font-mono text-[10px] text-[#9f868f]">
          Conectando player do Spotify...
        </div>
      )}
      <div ref={hostRef} className="relative z-10 h-full w-full" />
    </div>
  );
}
