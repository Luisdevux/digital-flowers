import {
  GiftSceneRenderer,
  type GiftSceneInput,
  type TimelineSnapshot,
} from '@digital-flowers/engine';
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';
import { useEffect, useRef } from 'react';

export interface SceneCanvasProps {
  readonly sceneInput: GiftSceneInput;
  readonly playing: boolean;
  readonly waitForSealInteraction?: boolean;
  readonly rendererRef?: RefObject<GiftSceneRenderer | null>;
  readonly onSnapshot?: (snapshot: TimelineSnapshot) => void;
  readonly className?: string;
}

export function SceneCanvas({
  sceneInput,
  playing,
  waitForSealInteraction = false,
  rendererRef,
  onSnapshot,
  className = '',
}: SceneCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const internalRef = useRef<GiftSceneRenderer | null>(null);
  const onSnapshotRef = useRef(onSnapshot);

  useEffect(() => {
    onSnapshotRef.current = onSnapshot;
  }, [onSnapshot]);

  useEffect(() => {
    const container = containerRef.current;
    if (container === null) return;

    const renderer = new GiftSceneRenderer({ waitForSealInteraction });
    renderer.mount(container);
    const unsubscribe = renderer.onStateChange((snapshot) => {
      onSnapshotRef.current?.(snapshot);
    });

    internalRef.current = renderer;
    if (rendererRef !== undefined) {
      rendererRef.current = renderer;
    }

    return () => {
      unsubscribe();
      renderer.dispose();
      internalRef.current = null;
      if (rendererRef !== undefined) {
        rendererRef.current = null;
      }
    };
  }, [rendererRef, waitForSealInteraction]);

  useEffect(() => {
    const renderer = internalRef.current;
    if (renderer === null) return;
    renderer.setScene(sceneInput);
    onSnapshotRef.current?.(renderer.getSnapshot());
    if (playing) {
      renderer.play();
    }
  }, [sceneInput]);

  useEffect(() => {
    const renderer = internalRef.current;
    if (renderer === null) return;
    if (playing) {
      renderer.play();
    } else {
      renderer.pause();
    }
  }, [playing]);

  const toNormalized = (event: ReactPointerEvent<HTMLDivElement>): [number, number] => {
    const rect = event.currentTarget.getBoundingClientRect();
    const nx = ((event.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    const ny = ((event.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1;
    return [nx, ny];
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const renderer = internalRef.current;
    if (renderer === null) return;
    const [nx, ny] = toNormalized(event);
    renderer.setPointerOrbit(nx, ny);
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const renderer = internalRef.current;
    if (renderer === null) return;
    const [nx, ny] = toNormalized(event);
    renderer.triggerPetalBurst(nx, ny);
  };

  const handlePointerLeave = (): void => {
    internalRef.current?.setPointerOrbit(0, 0);
  };

  return (
    <div
      ref={containerRef}
      onPointerMove={handlePointerMove}
      onPointerDown={handlePointerDown}
      onPointerLeave={handlePointerLeave}
      className={`relative cursor-pointer overflow-hidden bg-[#040305] select-none ${className}`}
    />
  );
}
