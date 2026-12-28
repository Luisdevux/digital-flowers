import type { GiftMusic } from '@digital-flowers/domain';
import { ExternalLink, Music, Pause, Play, Volume2, VolumeX } from 'lucide-react';
import type { RefObject } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { formatSeconds, SpotifyEmbed, type SpotifyEmbedHandle } from './SpotifyEmbed';

export interface RomanticAudioPlayerHandle {
  readonly playFromStart: () => void;
  readonly pause: () => void;
}

export interface RomanticAudioPlayerProps {
  readonly music: GiftMusic;
  readonly controllerRef?: RefObject<RomanticAudioPlayerHandle | null>;
  readonly className?: string;
}

export function RomanticAudioPlayer({
  music,
  controllerRef,
  className = '',
}: RomanticAudioPlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const spotifyFallbackRef = useRef<SpotifyEmbedHandle | null>(null);
  const fadeTimerRef = useRef<number | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(30);
  const [showSpotifyEmbed, setShowSpotifyEmbed] = useState(false);
  const [audioFailed, setAudioFailed] = useState(false);

  const hasDirectPreview =
    music.useOfficialEmbedOnly !== true &&
    typeof music.previewUrl === 'string' &&
    music.previewUrl.startsWith('https://') &&
    !audioFailed;

  const getClipBounds = useCallback(
    (mediaDuration: number): { start: number; end: number } => {
      const safeDur = Number.isFinite(mediaDuration) && mediaDuration > 1 ? mediaDuration : 30;
      const requestedStart = music.startAtSeconds ?? 0;
      // Preview streams are ~30s chorus clips; apply start/end when within preview window
      const start = requestedStart < safeDur - 1 ? Math.max(0, requestedStart) : 0;
      const requestedEnd = music.clipEndSeconds;
      const end =
        requestedEnd !== undefined && requestedEnd > start + 1 && requestedEnd <= safeDur
          ? requestedEnd
          : safeDur;
      return { start, end };
    },
    [music.startAtSeconds, music.clipEndSeconds],
  );

  const clearFade = useCallback((): void => {
    if (fadeTimerRef.current !== null) {
      window.clearInterval(fadeTimerRef.current);
      fadeTimerRef.current = null;
    }
  }, []);

  const startFadeIn = useCallback(
    (audio: HTMLAudioElement): void => {
      clearFade();
      audio.volume = 0.05;
      const targetVol = 0.94;
      const stepMs = 40;
      const steps = 28;
      let count = 0;
      fadeTimerRef.current = window.setInterval(() => {
        count += 1;
        const ratio = Math.min(1, count / steps);
        audio.volume = 0.05 + (targetVol - 0.05) * ratio;
        if (ratio >= 1) {
          clearFade();
        }
      }, stepMs);
    },
    [clearFade],
  );

  const playDirectAudioFromStart = useCallback((): void => {
    const audio = audioRef.current;
    if (audio === null) return;
    const { start } = getClipBounds(audio.duration || duration);
    try {
      audio.currentTime = start;
    } catch {
      // Ignore seek before metadata ready
    }
    audio.muted = false;
    setMuted(false);
    startFadeIn(audio);
    void audio
      .play()
      .then(() => {
        setIsPlaying(true);
      })
      .catch(() => {
        setIsPlaying(false);
      });
  }, [duration, getClipBounds, startFadeIn]);

  useEffect(() => {
    setAudioFailed(false);
    setIsPlaying(false);
    setCurrentTime(0);
    return () => {
      clearFade();
    };
  }, [music.trackId, music.previewUrl, clearFade]);

  useEffect(() => {
    if (controllerRef === undefined) return;
    controllerRef.current = {
      playFromStart: () => {
        if (hasDirectPreview) {
          playDirectAudioFromStart();
        } else {
          spotifyFallbackRef.current?.playFromStart();
        }
      },
      pause: () => {
        clearFade();
        if (hasDirectPreview) {
          audioRef.current?.pause();
          setIsPlaying(false);
        } else {
          spotifyFallbackRef.current?.pause();
        }
      },
    };
    return () => {
      controllerRef.current = null;
    };
  }, [controllerRef, hasDirectPreview, playDirectAudioFromStart, clearFade]);

  const handleTogglePlay = (): void => {
    const audio = audioRef.current;
    if (audio === null) return;
    if (isPlaying) {
      clearFade();
      audio.pause();
      setIsPlaying(false);
    } else {
      const { start, end } = getClipBounds(audio.duration || duration);
      if (audio.currentTime < start || audio.currentTime >= end - 0.3) {
        audio.currentTime = start;
      }
      audio.volume = 0.94;
      void audio
        .play()
        .then(() => {
          setIsPlaying(true);
        })
        .catch(() => {
          setIsPlaying(false);
        });
    }
  };

  const handleToggleMute = (): void => {
    const audio = audioRef.current;
    if (audio === null) return;
    const nextMuted = !muted;
    audio.muted = nextMuted;
    setMuted(nextMuted);
  };

  if (!hasDirectPreview) {
    return (
      <SpotifyEmbed
        trackId={music.trackId}
        startAtSeconds={music.startAtSeconds ?? 0}
        compact={true}
        controllerRef={spotifyFallbackRef}
        className={className}
      />
    );
  }

  const { start: clipStart, end: clipEnd } = getClipBounds(duration);
  const clipSpan = Math.max(1, clipEnd - clipStart);
  const relProgress = Math.max(0, Math.min(1, (currentTime - clipStart) / clipSpan));
  const spotifyTrackUrl = `https://open.spotify.com/track/${encodeURIComponent(music.trackId)}`;

  return (
    <div className={`space-y-2 ${className}`}>
      <audio
        ref={audioRef}
        src={music.previewUrl}
        preload="auto"
        playsInline
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) {
            setDuration(d);
          }
        }}
        onTimeUpdate={(e) => {
          const el = e.currentTarget;
          const { start, end } = getClipBounds(el.duration || duration);
          if (el.currentTime >= end - 0.15) {
            el.currentTime = start;
          }
          setCurrentTime(el.currentTime);
        }}
        onPlay={() => {
          setIsPlaying(true);
        }}
        onPause={() => {
          setIsPlaying(false);
        }}
        onEnded={() => {
          const audio = audioRef.current;
          if (audio !== null) {
            const { start } = getClipBounds(audio.duration || duration);
            audio.currentTime = start;
            void audio.play().catch(() => {
              setIsPlaying(false);
            });
          }
        }}
        onError={() => {
          setAudioFailed(true);
        }}
      />

      <div className="flex items-center gap-3 rounded-2xl border border-[#e8436d]/35 bg-[#120b10]/95 px-3 py-2.5 shadow-[0_8px_32px_rgba(0,0,0,0.55)] backdrop-blur-xl">
        {/* Album Cover with subtle vinyl spin */}
        <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-full border border-[#ff9bb3]/40 bg-[#1e131a] shadow-[0_0_16px_rgba(232,67,109,0.28)]">
          {music.albumArtUrl ? (
            <img
              src={music.albumArtUrl}
              alt={music.title}
              className={`h-full w-full object-cover ${isPlaying ? 'animate-[spin_14s_linear_infinite]' : ''}`}
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-[#ff9bb3]">
              <Music className="h-5 w-5" />
            </div>
          )}
          <span className="pointer-events-none absolute top-1/2 left-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[#ff9bb3]/40 bg-[#0d080b]" />
        </div>

        {/* Title, Artist & Progress Bar */}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <p className="truncate text-xs font-semibold text-[#f8eef1]">{music.title}</p>
            {isPlaying && (
              <span className="flex h-3 shrink-0 items-end gap-0.5" aria-hidden="true">
                <span className="h-2.5 w-0.5 animate-pulse rounded-full bg-[#ff7fa2]" />
                <span className="h-3 w-0.5 animate-pulse rounded-full bg-[#e8436d] [animation-delay:150ms]" />
                <span className="h-2 w-0.5 animate-pulse rounded-full bg-[#ffb3c6] [animation-delay:300ms]" />
              </span>
            )}
          </div>
          <p className="truncate text-[11px] text-[#b89fa7]">{music.artist}</p>

          <div className="mt-1.5 flex items-center gap-2">
            <input
              type="range"
              min={clipStart}
              max={clipEnd}
              step={0.1}
              value={Math.max(clipStart, Math.min(clipEnd, currentTime))}
              onChange={(e) => {
                const next = Number(e.target.value);
                if (audioRef.current !== null) {
                  audioRef.current.currentTime = next;
                }
                setCurrentTime(next);
              }}
              aria-label="Posição da música"
              className="h-1 flex-1 cursor-pointer accent-[#e8436d]"
            />
            <span className="shrink-0 font-mono text-[9px] tabular-nums text-[#9f868f]">
              {formatSeconds(Math.max(0, currentTime - clipStart))} / {formatSeconds(clipSpan)}
            </span>
          </div>
        </div>

        {/* Controls */}
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={handleTogglePlay}
            aria-label={isPlaying ? 'Pausar música' : 'Tocar música'}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-[#e8436d] text-white shadow-[0_0_16px_rgba(232,67,109,0.45)] transition hover:bg-[#f0567d] active:scale-95"
          >
            {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={handleToggleMute}
            aria-label={muted ? 'Ativar som' : 'Silenciar'}
            className="flex h-8 w-8 items-center justify-center rounded-full border border-[#2c2026] bg-[#1a1116] text-[#d4bec5] transition hover:border-[#e8436d] hover:text-white"
          >
            {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
          </button>

          <a
            href={spotifyTrackUrl}
            target="_blank"
            rel="noreferrer"
            title="Ouvir faixa completa no Spotify"
            className="hidden h-8 items-center gap-1 rounded-full border border-[#1db954]/40 bg-[#1db954]/10 px-2.5 text-[10px] font-medium text-[#7ee8a4] transition hover:bg-[#1db954]/20 sm:flex"
          >
            <span>Spotify</span>
            <ExternalLink className="h-3 w-3" />
          </a>

          <button
            type="button"
            onClick={() => {
              setShowSpotifyEmbed((prev) => !prev);
            }}
            title="Abrir player Spotify completo"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-[#2c2026] bg-[#1a1116] text-[#9f868f] transition hover:border-[#1db954] hover:text-[#7ee8a4] sm:hidden"
          >
            <ExternalLink className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Subtle progress line indicator */}
      <div className="sr-only">{Math.round(relProgress * 100)}% reproduzido</div>

      {showSpotifyEmbed && (
        <SpotifyEmbed
          trackId={music.trackId}
          startAtSeconds={music.startAtSeconds ?? 0}
          compact={true}
        />
      )}
    </div>
  );
}
