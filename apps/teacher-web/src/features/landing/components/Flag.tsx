import Image from "next/image";

/**
 * Flag emoji are two "regional indicator" letters; Windows has no glyphs for
 * them and shows the letters ("JP") instead. Render the same flag as an image,
 * from the CDN the language marquee already uses.
 */
export function countryOfFlag(emoji: string): string | null {
  const letters = Array.from(emoji)
    .map((ch) => ch.codePointAt(0)! - 0x1f1e6)
    .filter((n) => n >= 0 && n < 26)
    .map((n) => String.fromCharCode(97 + n));
  return letters.length === 2 ? letters.join("") : null;
}

export function Flag({ emoji, size = 20, className }: { emoji: string; size?: number; className?: string }) {
  const country = countryOfFlag(emoji);
  if (!country) return null;
  return (
    <Image
      src={`https://flagcdn.com/w40/${country}.png`}
      width={size}
      height={Math.round(size * 0.75)}
      alt=""
      aria-hidden="true"
      loading="lazy"
      // A 40px PNG gains nothing from the optimizer, and its server-side fetch can time out (504).
      unoptimized
      className={`inline-block shrink-0 rounded-[3px] object-cover shadow-sm ${className ?? ""}`}
      style={{ width: size, height: Math.round(size * 0.75) }}
    />
  );
}
