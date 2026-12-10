"use client";

import Image from "next/image";

import React from "react";
import Link from "next/link";
import { motion } from "framer-motion";

const languages = [
  { name: "English", code: "gb" },
  { name: "Spanish", code: "es" },
  { name: "French", code: "fr" },
  { name: "German", code: "de" },
  { name: "Italian", code: "it" },
  { name: "Portuguese", code: "pt" },
  { name: "Chinese", code: "cn" },
  { name: "Japanese", code: "jp" },
  { name: "Korean", code: "kr" },
  { name: "Hindi", code: "in" },
  { name: "Arabic", code: "sa" },
  { name: "Russian", code: "ru" },
];

/**
 * Two scrolling rows of languages. The rows are decoration for assistive
 * technology: they move, most of their links are off screen at any moment,
 * and every language appears four times. They used to put all 72 links in
 * the tab order (keyboard users tabbed onto invisible links) and read every
 * name twice (flag alt + label). Now the rows are aria-hidden and out of the
 * tab order, still clickable by pointer, and one real link below serves
 * keyboard and screen-reader users. With "reduce motion" the rows stop and
 * can be swiped instead.
 */
export default function LanguageMarquee() {
  // Two copies: the animation moves by -50%, exactly one copy, so the loop is seamless.
  const repeatedLanguages = [...languages, ...languages];

  return (
    <section className="py-16 overflow-hidden bg-bg">
      <motion.div
        className="mx-auto max-w-7xl px-4 mb-10 text-center"
        initial={{ opacity: 0, y: 16 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true }}
        transition={{ duration: 0.5 }}
      >
        <h3 className="text-sm font-semibold text-text-muted uppercase tracking-widest">
          Learn any of our 45+ supported languages
        </h3>
      </motion.div>

      <div aria-hidden="true" className="relative flex w-full overflow-hidden motion-reduce:overflow-x-auto group">
        <div className="absolute left-0 top-0 z-10 h-full w-32 bg-gradient-to-r from-bg to-transparent" />

        <div className="flex animate-marquee motion-reduce:animate-none group-hover:[animation-play-state:paused] whitespace-nowrap">
          {repeatedLanguages.map((lang, idx) => (
            <Link
              key={`${lang.name}-${idx}`}
              href={`/student/discover?lang=${lang.name.toLowerCase()}`}
              prefetch={false}
              tabIndex={-1}
              className="flex items-center gap-2.5 px-6 py-3 mx-2 rounded-xl border border-border bg-surface text-text shadow-sm hover:border-gold hover:shadow-md hover:-translate-y-0.5 transition-all duration-300"
            >
              <Image
                src={`https://flagcdn.com/w40/${lang.code}.png`}
                width="24"
                height="18"
                alt=""
                className="w-6 h-[18px] object-cover shrink-0 rounded-sm shadow-sm"
                loading="lazy"
                unoptimized
                decoding="async"
              />
              <span className="font-medium text-sm">{lang.name}</span>
            </Link>
          ))}
        </div>

        <div className="absolute right-0 top-0 z-10 h-full w-32 bg-gradient-to-l from-bg to-transparent" />
      </div>

      <div aria-hidden="true" className="relative flex w-full overflow-hidden motion-reduce:overflow-x-auto mt-4 group">
        <div className="absolute left-0 top-0 z-10 h-full w-32 bg-gradient-to-r from-bg to-transparent" />

        <div className="flex animate-marquee motion-reduce:animate-none group-hover:[animation-play-state:paused] whitespace-nowrap" style={{ animationDirection: "reverse" }}>
          {repeatedLanguages.slice().reverse().map((lang, idx) => (
            <Link
              key={`rev-${lang.name}-${idx}`}
              href={`/student/discover?lang=${lang.name.toLowerCase()}`}
              prefetch={false}
              tabIndex={-1}
              className="flex items-center gap-2.5 px-6 py-3 mx-2 rounded-xl border border-border bg-surface text-text shadow-sm hover:border-gold hover:shadow-md hover:-translate-y-0.5 transition-all duration-300"
            >
              <Image
                src={`https://flagcdn.com/w40/${lang.code}.png`}
                width="24"
                height="18"
                alt=""
                className="w-6 h-[18px] object-cover shrink-0 rounded-sm shadow-sm"
                loading="lazy"
                unoptimized
                decoding="async"
              />
              <span className="font-medium text-sm">{lang.name}</span>
            </Link>
          ))}
        </div>

        <div className="absolute right-0 top-0 z-10 h-full w-32 bg-gradient-to-l from-bg to-transparent" />
      </div>

      <p className="mt-8 text-center">
        <Link
          href="/student/discover"
          prefetch={false}
          className="text-sm font-semibold text-gold underline-offset-4 hover:underline focus-visible:underline"
        >
          Browse all languages and teachers
        </Link>
      </p>
    </section>
  );
}
