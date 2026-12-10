import Link from "next/link";
import { PLATFORM_STATS } from "../facts";

const ROW = ["Français", "日本語", "Español", "हिन्दी", "한국어", "Deutsch", "中文", "العربية", "Italiano", "Русский", "தமிழ்", "Português"];

/** A tilted ribbon of language names, each written in its own script, with the numbers below it. */
export default function ScriptBand({ languageCount }: { languageCount: number }) {
  return (
    <section aria-label="Language Metrics in numbers" className="relative z-10 bg-bg">
      <div aria-hidden="true" className="-mx-4 -rotate-2 overflow-hidden bg-[var(--primitive-indigo-950)] py-5 shadow-xl">
        <div className="flex w-max animate-marquee items-center whitespace-nowrap motion-reduce:animate-none">
          {[...ROW, ...ROW].map((name, i) => (
            <span key={`${name}-${i}`} className="flex items-center">
              <span className="px-7 font-display text-3xl font-semibold text-cream md:text-5xl">{name}</span>
              <span className="text-2xl text-gold">✦</span>
            </span>
          ))}
        </div>
      </div>

      <div className="mx-auto max-w-6xl px-4 pb-4 pt-14 sm:px-6">
        <dl className="grid grid-cols-2 gap-y-8 text-center md:grid-cols-4">
          {PLATFORM_STATS.map((stat) => (
            <div key={stat.label} className="flex flex-col-reverse">
              <dt className="mt-1 text-xs font-bold uppercase tracking-[0.16em] text-text-muted">{stat.label}</dt>
              <dd className="font-display text-5xl font-semibold text-text md:text-6xl">
                {stat.value}
                <span className="text-gold">{stat.suffix}</span>
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-8 text-center text-sm text-text-muted">
          {languageCount} languages on the platform ·{" "}
          <Link href="/student/discover" prefetch={false} className="font-bold text-text underline decoration-gold decoration-2 underline-offset-4">
            Browse teachers
          </Link>
        </p>
      </div>
    </section>
  );
}
