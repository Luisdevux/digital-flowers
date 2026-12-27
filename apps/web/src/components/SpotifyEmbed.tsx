import { spotifyTrackIdSchema } from '@digital-flowers/domain';
import { webConfig } from '../core/config';

export interface SpotifyEmbedProps {
  readonly trackId: string;
  readonly compact?: boolean;
  readonly className?: string;
}

export function SpotifyEmbed({ trackId, compact = true, className = '' }: SpotifyEmbedProps) {
  if (!spotifyTrackIdSchema.safeParse(trackId).success) {
    return null;
  }
  const embedSrc = `${webConfig.spotifyEmbedOrigin}/embed/track/${trackId}?utm_source=generator&theme=0`;

  return (
    <iframe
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
