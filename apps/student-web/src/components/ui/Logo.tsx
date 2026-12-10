import React from "react";
import Image from "next/image";

interface LogoProps {
  /**
   * "full"  -- emblem + "Language Metrics" wordmark beside it
   * "mark"  -- emblem only, no text
   */
  variant?: "full" | "mark";
  /** Height of the emblem in px (width follows its aspect ratio) */
  size?: number;
  className?: string;
}

/** Natural size of /brand/logo-mark.webp: the emblem from the logo artwork, background removed. */
const MARK = { width: 644, height: 596 };

export function Logo({ variant = "full", size = 36, className = "" }: LogoProps) {
  const isMark = variant === "mark";
  const width = Math.round((size * MARK.width) / MARK.height);

  return (
    <span className={["inline-flex items-center gap-2.5 shrink-0", className].filter(Boolean).join(" ")}>
      {/* The emblem's navy needs a light backing to stay visible on the dark theme. */}
      <span className="inline-flex shrink-0 rounded-full dark:bg-[#faf6ea] dark:p-1">
        <Image
          src="/brand/logo-mark.webp"
          alt={isMark ? "Language Metrics" : ""}
          width={width}
          height={size}
          style={{ width, height: size }}
          priority
          // Send the full-resolution file: a resized copy turns blurry when the visitor zooms in.
          unoptimized
          draggable={false}
        />
      </span>

      {/* Wordmark, set the way the artwork sets it */}
      {!isMark && (
        <span className="flex flex-col whitespace-nowrap font-display font-semibold uppercase leading-none">
          <span className="text-text tracking-[0.04em]" style={{ fontSize: size * 0.42 }}>
            Language
          </span>{" "}
          <span className="mt-1 text-gold tracking-[0.36em]" style={{ fontSize: size * 0.255 }}>
            Metrics
          </span>
        </span>
      )}
    </span>
  );
}
