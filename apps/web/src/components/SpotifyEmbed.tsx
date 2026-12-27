import { spotifyTrackIdSchema } from '@digital-flowers/domain';
import { webConfig } from '../core/config';

export interface SpotifyEmbedProps {
  readonly trackId: string;
  readonly startAtSeconds?: number;
  readonly compact?: boolean;
  readonly className?: string;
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
  className = '',
}: SpotifyEmbedProps) {
  if (!spotifyTrackIdSchema.safeParse(trackId).success) {
    return null;
  }
  const safeStart = Number.isFinite(startAtSeconds) ? Math.max(0, Math.floor(startAtSeconds)) : 0;
  const startParam = safeStart > 0 ? `&t=${safeStart}` : '';
  const embedSrc = `${webConfig.spotifyEmbedOrigin}/embed/track/${trackId}?utm_source=generator&theme=0${startParam}`;

  return (
    <iframe
      key={`${trackId}-${safeStart}`}
      title="Spotify Player"
      src={embedSrc}
      width="100%"
      height={compact ? 80 : 152}
      allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
      loading="lazy"
      referrerPolicy="strict-origin-when-cross-origin"
      className={`rounded-xl border border-[#2c2026] bg-[#120c10] ${className}`}
    />
  );
}
