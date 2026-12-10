/**
 * Everything the landing page states as a fact about the product, in one place.
 *
 * Where a client-safe module owns the value it is imported, so the page moves
 * when the product does. Two values live in server-only modules (the demo
 * class pulls in the database client, the commission pulls in zod); they are
 * mirrored here and `facts.test.ts` fails the build if they drift.
 */
import { COIN_PACKAGES, COIN_VALUE_INR, MIN_CUSTOM_TOPUP_INR } from "@repo/api-contracts/coin-packages";
import { STUDENT_CANCEL_WINDOW_HOURS } from "@repo/live-classes/cancel-window";

export { COIN_PACKAGES, COIN_VALUE_INR, MIN_CUSTOM_TOPUP_INR };

/** Mirrors DEMO_CLASS_COINS / DEMO_CLASS_MINUTES in @repo/live-classes (demo.ts). */
export const DEMO_CLASS = { coins: 29, minutes: 45 } as const;

/** Teacher share of a class payment: 100 − PLATFORM_COMMISSION_PCT (@repo/api-contracts). */
export const TEACHER_SHARE_PCT = 70;

/** Students can cancel until this many hours before a class starts. */
export const CANCEL_WINDOW_HOURS = STUDENT_CANCEL_WINDOW_HOURS;

/** Business terms the founders publish (not enforced by code). */
export const TEACHER_REGISTRATION_FEE_INR = 249;
export const INTERVIEW_WITHIN_DAYS = "5–6";
export const OUTREACH_COST_COINS = 50;
export const TYPICAL_HOURLY_RATE_INR = { min: 200, max: 1500 } as const;
export const COURSE_PRICE_INR = { min: 12_000, max: 45_000 } as const;

/** Headline numbers supplied by the business; update here, nowhere else. */
export const PLATFORM_STATS = [
  { label: "Verified teachers", value: 73, suffix: "+", decimals: 0 },
  { label: "Languages taught", value: 14, suffix: "+", decimals: 0 },
  { label: "Classes delivered", value: 500, suffix: "+", decimals: 0 },
  { label: "Average rating", value: 4.4, suffix: "/5", decimals: 1 },
] as const;

export const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
