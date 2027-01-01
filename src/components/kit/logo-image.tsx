"use client";

import { useState, type CSSProperties, type ReactNode } from "react";

import { cn } from "@/lib/utils";

type LogoImageProps = { src: string; size: number; className?: string; style: CSSProperties; fallback: ReactNode };

/** A company's logo, or `fallback` when its site no longer has it. */
export function LogoImage({ src, size, className, style, fallback }: LogoImageProps) {
  const [broken, setBroken] = useState<string>();
  if (broken === src) return fallback;
  return (
    // Already fetched and stored as a small data: or https: image.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      // It can fail before React has taken the page over, and then there is no error event to hear.
      ref={(img) => {
        if (img?.complete && img.naturalWidth === 0) setBroken(src);
      }}
      onError={() => setBroken(src)}
      src={src}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      referrerPolicy="no-referrer"
      className={cn("shrink-0 border border-line-soft bg-white object-contain p-0.5", className)}
      style={style}
    />
  );
}
