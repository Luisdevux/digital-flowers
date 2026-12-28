import {
  GiftSceneRenderer,
  type GiftSceneInput,
  type TimelineSnapshot,
} from '@digital-flowers/engine';
import { LocateFixed, Minus, Plus, RotateCw } from 'lucide-react';
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';
import { useEffect, useRef, useState } from 'react';

export interface SceneCanvasProps {
  readonly sceneInput: GiftSceneInput;
  readonly playing: boolean;
  readonly waitForSealInteraction?: boolean;
  readonly showCameraControls?: boolean;
  readonly rendererRef?: RefObject<GiftSceneRenderer | null>;
  readonly onSnapshot?: (snapshot: TimelineSnapshot) => void;
  readonly className?: string;
}

interface PointerState {
  x: number;
  y: number;
}

export function SceneCanvas({
  sceneInput,
  playing,
  waitForSealInteraction = false,
  showCameraControls = true,
  rendererRef,
  onSnapshot,
  className = '',
}: SceneCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const internalRef = useRef<GiftSceneRenderer | null>(null);
  const onSnapshotRef = useRef(onSnapshot);

  // Pointer drag / pinch state
  const activePointersRef = useRef<Map<number, PointerState>>(new Map());
  const dragStartRef = useRef<{ x: number; y: number; traveled: number }>({
    x: 0,
    y: 0,
    traveled: 0,
  });
  const lastPinchDistRef = useRef<number | null>(null);

  const [zoomPercent, setZoomPercent] = useState(100);
  const [autoRotate, setAutoRotate] = useState(false);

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

    const handleWheel = (event: WheelEvent): void => {
      event.preventDefault();
      const factor = event.deltaY < 0 ? 1.1 : 1 / 1.1;
      renderer.zoomBy(factor);
      setZoomPercent(Math.round(renderer.getZoom() * 100));
    };

    container.addEventListener('wheel', handleWheel, { passive: false });

    return () => {
      container.removeEventListener('wheel', handleWheel);
      unsubscribe();
      renderer.dispose();
      internalRef.current = null;
      if (rendererRef !== undefined) {
        rendererRef.current = null;
      }
    };
  }, [rendererRef]);

  useEffect(() => {
    const renderer = internalRef.current;
    if (renderer === null) return;
    renderer.setWaitForSealInteraction(waitForSealInteraction);
  }, [waitForSealInteraction]);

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

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    event.currentTarget.setPointerCapture(event.pointerId);
    activePointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (activePointersRef.current.size === 1) {
      dragStartRef.current = { x: event.clientX, y: event.clientY, traveled: 0 };
      lastPinchDistRef.current = null;
    } else if (activePointersRef.current.size === 2) {
      const pts = Array.from(activePointersRef.current.values());
      const a = pts[0];
      const b = pts[1];
      if (a && b) {
        lastPinchDistRef.current = Math.hypot(b.x - a.x, b.y - a.y);
      }
    }
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const renderer = internalRef.current;
    if (renderer === null) return;

    const prev = activePointersRef.current.get(event.pointerId);
    if (prev === undefined) {
      // Gentle hover parallax only when not dragging
      return;
    }

    const dx = event.clientX - prev.x;
    const dy = event.clientY - prev.y;
    activePointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    dragStartRef.current.traveled += Math.hypot(dx, dy);

    if (activePointersRef.current.size === 1) {
      // Full 360° spherical orbit rotation
      renderer.orbitBy(-dx * 0.0085, dy * 0.0068);
    } else if (activePointersRef.current.size === 2) {
      const pts = Array.from(activePointersRef.current.values());
      const a = pts[0];
      const b = pts[1];
      if (a && b) {
        const dist = Math.hypot(b.x - a.x, b.y - a.y);
        if (lastPinchDistRef.current !== null && lastPinchDistRef.current > 4) {
          renderer.zoomBy(dist / lastPinchDistRef.current);
          setZoomPercent(Math.round(renderer.getZoom() * 100));
        }
        lastPinchDistRef.current = dist;
      }
    }
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const renderer = internalRef.current;
    const wasSingle = activePointersRef.current.size === 1;
    activePointersRef.current.delete(event.pointerId);
    if (activePointersRef.current.size < 2) {
      lastPinchDistRef.current = null;
    }
    if (wasSingle && dragStartRef.current.traveled < 6 && renderer !== null) {
      const [nx, ny] = toNormalized(event);
      renderer.triggerPetalBurst(nx, ny);
    }
  };

  const handleDoubleClick = (): void => {
    const renderer = internalRef.current;
    if (renderer === null) return;
    renderer.resetCamera();
    setZoomPercent(100);
  };

  const handleZoomStep = (multiplier: number): void => {
    const renderer = internalRef.current;
    if (renderer === null) return;
    renderer.zoomBy(multiplier);
    setZoomPercent(Math.round(renderer.getZoom() * 100));
  };

  const handleToggleAutoRotate = (): void => {
    const renderer = internalRef.current;
    if (renderer === null) return;
    const next = !autoRotate;
    setAutoRotate(next);
    renderer.setAutoRotate(next);
  };

  const handleResetCamera = (): void => {
    const renderer = internalRef.current;
    if (renderer === null) return;
    renderer.resetCamera();
    setZoomPercent(100);
  };

  return (
    <div
      ref={containerRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onDoubleClick={handleDoubleClick}
      className={`relative cursor-grab touch-none overflow-hidden bg-[#040305] select-none active:cursor-grabbing ${className}`}
    >
      {showCameraControls && (
        <div
          onPointerDown={(e) => {
            e.stopPropagation();
          }}
          onPointerUp={(e) => {
            e.stopPropagation();
          }}
          onDoubleClick={(e) => {
            e.stopPropagation();
          }}
          className="absolute top-[max(0.75rem,env(safe-area-inset-top))] left-3 z-20 flex items-center gap-0.5 rounded-full border border-[#2c2026]/90 bg-[#0d090c]/85 p-1 text-[#e8d6dc] shadow-lg backdrop-blur-md sm:gap-1"
        >
          <button
            type="button"
            title="Afastar zoom"
            onClick={() => {
              handleZoomStep(1 / 1.18);
            }}
            className="flex h-7 w-7 items-center justify-center rounded-full transition hover:bg-[#e8436d]/25 hover:text-white"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <span className="hidden min-w-[38px] text-center font-mono text-[10px] tabular-nums text-[#d4bec5] sm:inline-block">
            {zoomPercent}%
          </span>
          <button
            type="button"
            title="Aproximar zoom"
            onClick={() => {
              handleZoomStep(1.18);
            }}
            className="flex h-7 w-7 items-center justify-center rounded-full transition hover:bg-[#e8436d]/25 hover:text-white"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <span className="mx-0.5 h-4 w-px bg-[#2c2026]" />
          <button
            type="button"
            title={autoRotate ? 'Parar rotação 360°' : 'Girar 360° automaticamente'}
            onClick={handleToggleAutoRotate}
            className={`flex h-7 w-7 items-center justify-center rounded-full transition ${
              autoRotate
                ? 'bg-[#e8436d] text-white'
                : 'hover:bg-[#e8436d]/25 hover:text-white'
            }`}
          >
            <RotateCw className={`h-3.5 w-3.5 ${autoRotate ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            title="Centralizar câmera"
            onClick={handleResetCamera}
            className="flex h-7 w-7 items-center justify-center rounded-full transition hover:bg-[#e8436d]/25 hover:text-white"
          >
            <LocateFixed className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
