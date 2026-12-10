import type { ReactNode } from 'react';

import { useState } from 'react';

import { isIconFailed, markIconFailed } from '@/lib/iconCache';

/** Displays a local fallback when an optional remote image cannot be loaded, remembering failed URLs across remounts. */
export function ImageWithFallback({
  src,
  alt = '',
  fallback = null,
  className,
  loading,
  fetchPriority,
  width,
  height,
}: {
  src: string | null | undefined;
  alt?: string;
  fallback?: ReactNode;
  className?: string;
  loading?: 'eager' | 'lazy';
  fetchPriority?: 'high' | 'low' | 'auto';
  width?: number;
  height?: number;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  if (!src || failedSrc === src || isIconFailed(src)) return fallback;

  return (
    <img
      src={src}
      alt={alt}
      width={width}
      height={height}
      decoding="async"
      referrerPolicy="no-referrer"
      fetchPriority={fetchPriority}
      className={className}
      loading={loading}
      onError={() => {
        markIconFailed(src);
        setFailedSrc(src);
      }}
    />
  );
}
