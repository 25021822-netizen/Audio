import { useState } from 'react';
import { Disc3 } from 'lucide-react';
import { DEFAULT_COVERS } from '../types/music';

interface CoverArtworkProps {
  src?: string;
  alt: string;
  fallbackIndex?: number;
  size?: 'lg' | 'sm';
  isPlaying?: boolean;
}

export function CoverArtwork({
  src,
  alt,
  fallbackIndex = 0,
  size = 'lg',
  isPlaying = false,
}: CoverArtworkProps) {
  const [imgError, setImgError] = useState(false);
  const resolvedSrc = src || DEFAULT_COVERS[fallbackIndex % DEFAULT_COVERS.length];

  if (imgError || !resolvedSrc) {
    return (
      <div
        className={`relative w-full h-full flex items-center justify-center bg-gradient-to-br from-[#1F232B] via-[#15181E] to-[#0E0F12] border border-white/[0.08] overflow-hidden ${
          size === 'lg' ? 'rounded-xl' : 'rounded-md'
        }`}
      >
        <Disc3
          className={`${
            size === 'lg' ? 'w-16 h-16' : 'w-5 h-5'
          } text-[#E5A93C]/80 ${isPlaying ? 'animate-vinyl-slow' : ''}`}
        />
      </div>
    );
  }

  return (
    <div
      className={`relative w-full h-full overflow-hidden bg-[#1D2027] border border-white/[0.08] ${
        size === 'lg' ? 'rounded-xl' : 'rounded-md'
      }`}
    >
      <img
        src={resolvedSrc}
        alt={alt}
        referrerPolicy="no-referrer"
        onError={() => setImgError(true)}
        className="w-full h-full object-cover select-none"
      />
      {size === 'lg' && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/35 via-transparent to-white/[0.04]"
        />
      )}
    </div>
  );
}
