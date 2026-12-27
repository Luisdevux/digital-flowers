import { useMemo } from 'react';
import { renderSVG } from 'uqr';

export interface QrCodeSvgProps {
  readonly value: string;
  readonly size?: number;
  readonly className?: string;
}

export function QrCodeSvg({ value, size = 168, className = '' }: QrCodeSvgProps) {
  const svg = useMemo(() => {
    return renderSVG(value, {
      border: 2,
      ecc: 'M',
      whiteColor: '#f4ede1',
      blackColor: '#120c10',
    });
  }, [value]);

  const dataUri = useMemo(
    () => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
    [svg],
  );

  return (
    <img
      src={dataUri}
      width={size}
      height={size}
      alt="QR Code do presente"
      className={`rounded-xl border border-[#2c2026] bg-[#f4ede1] p-1 ${className}`}
    />
  );
}

export function buildQrSvgBlob(value: string): Blob {
  const svg = renderSVG(value, {
    border: 2,
    ecc: 'M',
    whiteColor: '#f4ede1',
    blackColor: '#120c10',
  });
  return new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
}
