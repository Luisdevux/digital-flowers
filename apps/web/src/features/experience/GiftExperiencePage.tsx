import type {
  PublicGiftLockedDto,
  PublicGiftUnlockedDto,
} from '@digital-flowers/domain';
import {
  resolveEffectiveSceneConfig,
  type GiftSceneRenderer,
  type TimelineSnapshot,
} from '@digital-flowers/engine';
import { Eye, EyeOff, Flower2, Heart, Lock, Music, RotateCcw } from 'lucide-react';
import { type SubmitEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  RomanticAudioPlayer,
  type RomanticAudioPlayerHandle,
} from '../../components/RomanticAudioPlayer';
import { SceneCanvas } from '../../components/SceneCanvas';
import { apiClient, ApiClientError, type DynamicCatalog } from '../../core/api-client';
import { resolveGiftSceneInput } from '../../core/scene-resolver';

export function GiftExperiencePage() {
  const { shareToken } = useParams<{ shareToken: string }>();
  const rendererRef = useRef<GiftSceneRenderer | null>(null);
  const audioPlayerRef = useRef<RomanticAudioPlayerHandle | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<DynamicCatalog | null>(null);
  const [lockedGift, setLockedGift] = useState<PublicGiftLockedDto | null>(null);
  const [unlockedGift, setUnlockedGift] = useState<PublicGiftUnlockedDto | null>(null);

  const [passcode, setPasscode] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);

  const [hasOpenedGift, setHasOpenedGift] = useState(false);
  const [showMusicBar, setShowMusicBar] = useState(true);
  const [snapshot, setSnapshot] = useState<TimelineSnapshot | null>(null);

  useEffect(() => {
    if (!shareToken) {
      setError('Link de presente inválido.');
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);

    Promise.all([apiClient.getPublicGift(shareToken), apiClient.fetchCatalog()])
      .then(([giftData, catalogData]) => {
        if (cancelled) return;
        setCatalog(catalogData);
        if (giftData.locked) {
          setLockedGift(giftData);
          setUnlockedGift(null);
        } else {
          setUnlockedGift(giftData);
          setLockedGift(null);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiClientError) {
          setError(
            err.status === 404 ? 'Este presente não foi encontrado ou expirou.' : err.message,
          );
        } else {
          setError('Não foi possível carregar este presente agora.');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [shareToken]);

  const handleUnlock = async (event: SubmitEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!shareToken) return;
    setUnlockError(null);
    setUnlocking(true);
    try {
      const result = await apiClient.unlockPublicGift(shareToken, passcode.trim());
      setUnlockedGift(result);
      setLockedGift(null);
      setPasscode('');
    } catch (err) {
      if (err instanceof ApiClientError) {
        setUnlockError(err.message);
      } else {
        setUnlockError('Erro ao verificar a resposta secreta.');
      }
    } finally {
      setUnlocking(false);
    }
  };

  const sceneInput = useMemo(() => {
    if (unlockedGift === null || catalog === null) return null;
    try {
      return resolveGiftSceneInput(unlockedGift, catalog);
    } catch {
      return null;
    }
  }, [unlockedGift, catalog]);

  const effectiveScene = useMemo(() => {
    if (sceneInput === null) return null;
    return resolveEffectiveSceneConfig(sceneInput.sceneTemplate, sceneInput.visual);
  }, [sceneInput]);

  const handleSnapshot = useCallback((next: TimelineSnapshot) => {
    setSnapshot(next);
  }, []);

  const handleOpenGift = (): void => {
    setHasOpenedGift(true);
    // Synchronously triggered inside the user click gesture for 100% browser autoplay compliance!
    audioPlayerRef.current?.playFromStart();
    if (!effectiveScene?.stages.includes('sealed')) {
      rendererRef.current?.reset();
    }
    rendererRef.current?.triggerSealOpen();
    rendererRef.current?.play();
  };

  const handleReplay = (): void => {
    rendererRef.current?.reset();
    if (hasOpenedGift || !effectiveScene?.stages.includes('sealed')) {
      rendererRef.current?.triggerSealOpen();
    }
    rendererRef.current?.play();
    audioPlayerRef.current?.playFromStart();
  };

  if (loading) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-[#050406] text-[#d4bec5]">
        <Flower2 className="mb-3 h-8 w-8 animate-pulse text-[#e8436d]" />
        <p className="font-mono text-xs tracking-widest uppercase">Preparando seu presente...</p>
      </div>
    );
  }

  if (error !== null) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-[#050406] px-6 text-center">
        <Flower2 className="mb-4 h-10 w-10 text-[#6e525c]" />
        <h1 className="text-3xl text-[#f5ecee]" style={{ fontFamily: 'var(--font-display)' }}>
          Ops...
        </h1>
        <p className="mt-2 max-w-sm text-sm text-[#b89fa7]">{error}</p>
      </div>
    );
  }

  if (lockedGift !== null) {
    return (
      <div className="relative flex min-h-[100dvh] items-center justify-center bg-[#050406] px-4 py-8">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_40%,rgba(232,67,109,0.16),transparent_60%)]" />
        <div className="relative z-10 w-full max-w-md rounded-2xl border border-[#2c2026] bg-[#120c10]/90 p-6 text-center shadow-2xl backdrop-blur-xl sm:p-8">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-[#e8436d]/40 bg-[#e8436d]/10 text-[#ff9bb3]">
            <Lock className="h-5 w-5" />
          </div>
          <h1
            className="text-3xl font-semibold text-[#f5ecee]"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            {lockedGift.title}
          </h1>
          <p className="mt-3 text-sm text-[#d9c5cc]">{lockedGift.promptQuestion}</p>

          <form
            onSubmit={(e) => {
              void handleUnlock(e);
            }}
            className="mt-6 space-y-4 text-left"
          >
            <div className="relative">
              <input
                type={showPasscode ? 'text' : 'password'}
                required
                autoFocus
                value={passcode}
                onChange={(e) => {
                  setPasscode(e.target.value);
                }}
                placeholder="Digite sua resposta..."
                className="w-full rounded-xl border border-[#2c2026] bg-[#0a0709] py-3 pr-11 pl-4 text-center text-base text-[#f5ecee] placeholder-[#6b555c] outline-none transition focus:border-[#e8436d] sm:text-sm"
              />
              <button
                type="button"
                onClick={() => {
                  setShowPasscode((prev) => !prev);
                }}
                aria-label={showPasscode ? 'Ocultar resposta' : 'Ver resposta'}
                className="absolute top-1/2 right-2.5 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-[#9f868f] hover:text-white"
              >
                {showPasscode ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>

            {unlockError !== null && (
              <p className="text-center text-xs text-[#ffb3c6]">{unlockError}</p>
            )}

            <button
              type="submit"
              disabled={unlocking}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#e8436d] px-4 py-3 text-sm font-medium text-white transition hover:bg-[#f0567d] disabled:opacity-60"
            >
              <Heart className="h-4 w-4" />
              {unlocking ? 'Abrindo...' : 'Desbloquear Presente'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  if (sceneInput === null || unlockedGift === null || effectiveScene === null) {
    return null;
  }

  const templateHasSeal = effectiveScene.stages.includes('sealed');
  const needsSealTap =
    templateHasSeal &&
    !hasOpenedGift &&
    (snapshot === null || snapshot.stage === 'sealed');
  const needsCurtainTap = !templateHasSeal && !hasOpenedGift;
  const needsOpenTap = needsSealTap || needsCurtainTap;

  const musicDockVisible = unlockedGift.music !== null && showMusicBar && !needsOpenTap;

  return (
    <div className="relative flex h-[100dvh] w-full flex-col overflow-hidden bg-[#040305]">
      <div className="relative min-h-0 w-full flex-1">
        <SceneCanvas
          sceneInput={sceneInput}
          playing={!needsCurtainTap}
          waitForSealInteraction={true}
          showCameraControls={!needsOpenTap}
          rendererRef={rendererRef}
          onSnapshot={handleSnapshot}
          className="h-full w-full"
        />

        {/* Romantic sealed-gift curtain for direct bouquet/garden gifts (never shows bare green stems!) */}
        {needsCurtainTap && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-[#050307]/96 px-6 text-center backdrop-blur-md">
            <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_42%,rgba(232,67,109,0.22),transparent_58%)]" />
            <div className="relative z-10 flex max-w-sm flex-col items-center">
              <div className="mb-5 flex h-16 w-16 items-center justify-center rounded-full border border-[#ff9bb3]/45 bg-[#e8436d]/15 text-[#ff9bb3] shadow-[0_0_40px_rgba(232,67,109,0.45)]">
                <Heart className="h-7 w-7 animate-pulse fill-current" />
              </div>
              {unlockedGift.recipientName && (
                <p className="mb-1.5 font-mono text-[11px] tracking-[0.22em] text-[#ff9bb3] uppercase">
                  Para {unlockedGift.recipientName}
                </p>
              )}
              <h1
                className="text-3xl font-semibold text-[#f8eef1] sm:text-4xl"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                {unlockedGift.title}
              </h1>
              {unlockedGift.letter.openingLine && (
                <p className="mt-3 text-sm text-[#cbb4bc]">
                  {unlockedGift.letter.openingLine}
                </p>
              )}
              <button
                type="button"
                onClick={handleOpenGift}
                className="mt-8 flex items-center gap-2.5 rounded-full border border-[#ff9bb3]/60 bg-[#e8436d] px-7 py-3.5 text-sm font-medium text-white shadow-[0_0_36px_rgba(232,67,109,0.5)] transition hover:scale-105 hover:bg-[#f0567d] active:scale-95"
              >
                <Heart className="h-4 w-4 shrink-0 fill-current" />
                <span>Toque para abrir seu presente</span>
              </button>
              {unlockedGift.music !== null && (
                <p className="mt-3 flex items-center gap-1.5 font-mono text-[10px] text-[#9f868f]">
                  <Music className="h-3 w-3 text-[#ff9bb3]" />
                  <span>Com trilha sonora · ative o som</span>
                </p>
              )}
            </div>
          </div>
        )}

        {/* Envelope seal CTA when scene begins with the 3D ASCII sealed letter */}
        {needsSealTap && (
          <div
            className={`pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-end px-4 ${
              sceneInput.visual.showLiveCode
                ? 'pb-[calc(clamp(96px,21dvh,180px)+1rem)]'
                : 'pb-[max(2.25rem,calc(env(safe-area-inset-bottom)+1.75rem))]'
            }`}
          >
            <button
              type="button"
              onClick={handleOpenGift}
              className="pointer-events-auto flex max-w-full items-center gap-2.5 rounded-full border border-[#ff9bb3]/50 bg-[#1a0d14]/90 px-6 py-3 text-sm font-medium text-[#fff0f4] shadow-[0_0_32px_rgba(232,67,109,0.45)] backdrop-blur-md transition hover:scale-105 hover:bg-[#e8436d] active:scale-95"
            >
              <Heart className="h-4 w-4 shrink-0 fill-current" />
              <span>Toque para abrir seu presente</span>
            </button>
          </div>
        )}

        <div className="absolute top-[max(0.75rem,env(safe-area-inset-top))] right-3 z-20 flex items-center gap-2">
          {unlockedGift.music !== null && (
            <button
              type="button"
              onClick={() => {
                setShowMusicBar((prev) => !prev);
              }}
              title="Alternar player de música"
              className="flex h-9 w-9 items-center justify-center rounded-full border border-[#2c2026] bg-[#120c10]/85 text-[#f5ecee] backdrop-blur-md transition hover:border-[#e8436d]"
            >
              <Music className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={handleReplay}
            title="Reassistir animação"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-[#2c2026] bg-[#120c10]/85 text-[#f5ecee] backdrop-blur-md transition hover:border-[#e8436d]"
          >
            <RotateCcw className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Pre-mounted so audio element / Spotify API is ready BEFORE tap; transitions into non-overlapping dock */}
      {unlockedGift.music !== null && (
        <div
          className={
            musicDockVisible
              ? 'relative z-20 w-full shrink-0 border-t border-[#2c2026]/80 bg-[#050406]/95 px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur-md'
              : 'pointer-events-none fixed right-0 bottom-0 left-0 -z-10 w-full px-3 opacity-0'
          }
        >
          <div className="mx-auto w-full max-w-[460px]">
            <RomanticAudioPlayer
              music={unlockedGift.music}
              controllerRef={audioPlayerRef}
            />
          </div>
        </div>
      )}
    </div>
  );
}
