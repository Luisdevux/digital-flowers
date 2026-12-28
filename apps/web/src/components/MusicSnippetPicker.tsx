import type { GiftMusic } from '@digital-flowers/domain';
import { CheckCircle2, Pause, Play, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatSeconds } from './SpotifyEmbed';

export interface MusicSnippetPickerProps {
  readonly music: GiftMusic;
  readonly onChange: (next: GiftMusic) => void;
}

function generateDeterministicWaveform(seedText: string, bars = 44): readonly number[] {
  let h = 2166136261;
  for (let i = 0; i < seedText.length; i += 1) {
    h ^= seedText.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const result: number[] = [];
  for (let i = 0; i < bars; i += 1) {
    h = Math.imul(h ^ (i + 17), 1664525) + 1013904223;
    const rand = ((h >>> 0) % 1000) / 1000;
    const env = Math.sin((i / (bars - 1)) * Math.PI);
    const height = Math.max(0.18, Math.min(1, 0.25 + env * 0.42 + rand * 0.38));
    result.push(height);
  }
  return result;
}

export function MusicSnippetPicker({ music, onChange }: MusicSnippetPickerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [auditionPlaying, setAuditionPlaying] = useState(false);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [previewDuration, setPreviewDuration] = useState(30);

  const hasPreview =
    music.useOfficialEmbedOnly !== true &&
    typeof music.previewUrl === 'string' &&
    music.previewUrl.startsWith('https://');
  const isOfficialSpotifyAudio =
    hasPreview && (music.previewUrl?.startsWith('https://p.scdn.co/') ?? false);
  const maxSpan = hasPreview ? Math.max(10, Math.round(previewDuration)) : Math.min(360, music.durationSeconds ?? 240);
  const startSec = Math.max(0, Math.min(maxSpan - 1, music.startAtSeconds ?? 0));
  const endSec = Math.max(
    startSec + 1,
    Math.min(maxSpan, music.clipEndSeconds ?? maxSpan),
  );

  const bars = useMemo(() => generateDeterministicWaveform(music.trackId, 44), [music.trackId]);

  useEffect(() => {
    setAuditionPlaying(false);
    setPlayheadSec(startSec);
    if (audioRef.current !== null) {
      audioRef.current.pause();
    }
  }, [music.trackId, music.previewUrl]);

  const applySnippet = (nextStart: number, nextEnd?: number): void => {
    const safeStart = Math.max(0, Math.min(maxSpan - 1, Math.floor(nextStart)));
    const safeEnd =
      nextEnd !== undefined
        ? Math.max(safeStart + 2, Math.min(maxSpan, Math.floor(nextEnd)))
        : Math.max(safeStart + 2, Math.min(maxSpan, endSec));

    onChange({
      ...music,
      startAtSeconds: safeStart,
      clipEndSeconds: safeEnd,
    });

    if (audioRef.current !== null && auditionPlaying) {
      audioRef.current.currentTime = safeStart;
    }
  };

  const handleToggleAudition = (): void => {
    const audio = audioRef.current;
    if (audio === null || !hasPreview) return;
    if (auditionPlaying) {
      audio.pause();
      setAuditionPlaying(false);
    } else {
      audio.currentTime = startSec;
      audio.volume = 0.88;
      void audio
        .play()
        .then(() => {
          setAuditionPlaying(true);
        })
        .catch(() => {
          setAuditionPlaying(false);
        });
    }
  };

  const presets: ReadonlyArray<{ label: string; start: number; end: number }> = hasPreview
    ? [
        { label: 'Refrão completo', start: 0, end: maxSpan },
        { label: 'Início suave', start: 0, end: Math.min(maxSpan, 15) },
        { label: 'Clímax central', start: Math.round(maxSpan * 0.25), end: Math.round(maxSpan * 0.85) },
        { label: 'Final romântico', start: Math.round(maxSpan * 0.45), end: maxSpan },
      ]
    : [
        { label: 'Início (0:00)', start: 0, end: Math.min(maxSpan, 45) },
        { label: 'Verso (0:30)', start: Math.min(maxSpan - 5, 30), end: Math.min(maxSpan, 75) },
        { label: 'Refrão (~0:50)', start: Math.min(maxSpan - 5, 50), end: Math.min(maxSpan, 100) },
        { label: 'Clímax (~1:30)', start: Math.min(maxSpan - 5, 90), end: Math.min(maxSpan, 145) },
      ];

  return (
    <div className="space-y-3 rounded-xl border border-[#2c2026] bg-[#0e090c] p-3">
      {hasPreview && (
        <audio
          ref={audioRef}
          src={music.previewUrl}
          preload="metadata"
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 5) {
              setPreviewDuration(d);
            }
          }}
          onTimeUpdate={(e) => {
            const el = e.currentTarget;
            if (el.currentTime >= endSec - 0.1) {
              el.currentTime = startSec;
            }
            setPlayheadSec(el.currentTime);
          }}
          onPause={() => {
            setAuditionPlaying(false);
          }}
          onEnded={() => {
            setAuditionPlaying(false);
          }}
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Sparkles className="h-3.5 w-3.5 text-[#ff9bb3]" />
          <span className="text-[11px] font-medium text-[#f5ecee]">
            Escolher melhor trecho da música
          </span>
        </div>
        {hasPreview ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 font-mono text-[9px] text-emerald-300">
            <CheckCircle2 className="h-2.5 w-2.5" />{' '}
            {isOfficialSpotifyAudio ? 'Áudio oficial · Autoplay' : 'Áudio verificado · Autoplay'}
          </span>
        ) : (
          <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono text-[9px] text-amber-200">
            Player oficial Spotify
          </span>
        )}
      </div>

      {/* Interactive Visual Waveform Bar */}
      <div className="space-y-1.5">
        <div className="flex items-center gap-2">
          {hasPreview && (
            <button
              type="button"
              onClick={handleToggleAudition}
              title={auditionPlaying ? 'Pausar prévia do trecho' : 'Ouvir trecho selecionado'}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#e8436d] text-white transition hover:bg-[#f0567d]"
            >
              {auditionPlaying ? (
                <Pause className="h-3.5 w-3.5" />
              ) : (
                <Play className="ml-0.5 h-3.5 w-3.5" />
              )}
            </button>
          )}

          <div
            className="relative flex h-11 flex-1 cursor-pointer items-end gap-[2px] rounded-lg border border-[#2c2026] bg-[#070507] px-2 py-1.5"
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
              const clickedSec = Math.floor(ratio * maxSpan);
              applySnippet(clickedSec, Math.max(clickedSec + 8, endSec));
            }}
            title="Clique na onda sonora para marcar o início do trecho"
          >
            {bars.map((amp, idx) => {
              const barSec = (idx / Math.max(1, bars.length - 1)) * maxSpan;
              const inWindow = barSec >= startSec && barSec <= endSec;
              const isPlayed = auditionPlaying && inWindow && barSec <= playheadSec;
              return (
                <span
                  key={idx}
                  style={{ height: `${Math.round(amp * 100)}%` }}
                  className={`flex-1 rounded-full transition-colors ${
                    isPlayed
                      ? 'bg-[#ff9bb3]'
                      : inWindow
                        ? 'bg-[#e8436d]'
                        : 'bg-[#36262e]'
                  }`}
                />
              );
            })}
          </div>
        </div>

        <div className="flex items-center justify-between font-mono text-[10px] text-[#b89fa7]">
          <span>
            Início: <strong className="text-[#ff9bb3]">{formatSeconds(startSec)}</strong>
          </span>
          <span>
            Duração do trecho: <strong className="text-[#f5ecee]">{formatSeconds(endSec - startSec)}</strong>
          </span>
          <span>
            Fim: <strong className="text-[#ff9bb3]">{formatSeconds(endSec)}</strong>
          </span>
        </div>
      </div>

      {/* Start & End Precision Sliders */}
      <div className="grid grid-cols-2 gap-2.5">
        <label className="text-[10px] text-[#b89fa7]">
          Começa em ({formatSeconds(startSec)})
          <input
            type="range"
            min={0}
            max={Math.max(1, maxSpan - 2)}
            step={1}
            value={startSec}
            onChange={(e) => {
              const v = Number(e.target.value);
              applySnippet(v, Math.max(v + 2, endSec));
            }}
            className="mt-1 w-full accent-[#e8436d]"
          />
        </label>
        <label className="text-[10px] text-[#b89fa7]">
          Termina em ({formatSeconds(endSec)})
          <input
            type="range"
            min={Math.min(maxSpan, startSec + 2)}
            max={maxSpan}
            step={1}
            value={endSec}
            onChange={(e) => {
              applySnippet(startSec, Number(e.target.value));
            }}
            className="mt-1 w-full accent-[#e8436d]"
          />
        </label>
      </div>

      {/* 1-Click Best-Part Presets */}
      <div className="space-y-1">
        <span className="font-mono text-[9px] tracking-widest text-[#9f868f] uppercase">
          Melhores trechos rápidos
        </span>
        <div className="flex flex-wrap gap-1.5">
          {presets.map((preset) => {
            const active = startSec === preset.start && endSec === preset.end;
            return (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  applySnippet(preset.start, preset.end);
                }}
                className={`rounded-lg border px-2 py-1 text-[10px] transition ${
                  active
                    ? 'border-[#e8436d] bg-[#e8436d]/20 text-[#ffb3c6]'
                    : 'border-[#2c2026] bg-[#150e13] text-[#c7b1b8] hover:border-[#e8436d]/60'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
