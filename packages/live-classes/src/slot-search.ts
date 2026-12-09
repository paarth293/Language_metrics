/**
 * What a student may pick: the dates a teacher has bookable slots on, and the
 * slots on one date. Read-only and cacheable, but never authoritative: the
 * reservation and booking paths re-run the engine against fresh data.
 *
 * Dates are the STUDENT's calendar dates. A teacher in Kolkata with a 07:00
 * slot is offering the previous evening to a student in New York, so slots are
 * generated on the teacher's dates and re-bucketed into the student's.
 */
import { db } from "@repo/database";
import { generateSlots, type Slot } from "./availability";
import { classMinutesFor, loadAvailability, toEngineInput, type LoadedAvailability } from "./availability-data";
import { BookingError, classPrice, rateInInrPaise } from "./booking";
import { isUuid } from "./ids";
import { addDaysToDateKey, daysBetweenDateKeys, isDateKey, isValidTimeZone, localDateKey } from "./time-zone";

/** Longest span of dates one request may ask about. */
export const MAX_SEARCH_DAYS = 62;

export interface ClassOptionQuote {
  isDemo: boolean;
  bookingType: "DEMO" | "HOURLY" | "COURSE";
  rateId: string | null;
  durationMinutes: number;
  /** Coins this class will hold. Display only; the server recomputes at booking. */
  coins: number;
}

/** Turn "which class type" into a length and a price, under this teacher's rules. */
export async function quoteClassOption(loaded: LoadedAvailability, rateId: string | null): Promise<ClassOptionQuote> {
  const isDemo = rateId === null;
  const durationMinutes = classMinutesFor(isDemo, loaded.preferences);
  const rate = rateId ? loaded.rates.find((r) => r.id === rateId) : null;
  if (rateId && !rate) throw new BookingError("INVALID_RATE", "Invalid rate selected", 400);
  const coins = classPrice(
    rate ? { type: rate.type, amount: await rateInInrPaise(rate) } : null,
    durationMinutes
  );
  return {
    isDemo,
    bookingType: rate ? rate.type : "DEMO",
    rateId: rate ? rate.id : null,
    durationMinutes,
    coins,
  };
}

export interface SearchParams {
  teacherId: string;
  /** null = the demo class. */
  rateId: string | null;
  studentTimeZone: string;
  now?: Date;
  /** Reschedule: this class's own time is free. */
  excludeSessionId?: string;
}

function assertSearchable(params: SearchParams, loaded: LoadedAvailability) {
  if (!loaded.teacherFound || loaded.status !== "APPROVED") {
    throw new BookingError("TEACHER_NOT_AVAILABLE", "Teacher not found or not available", 404);
  }
}

function validateParams(params: SearchParams) {
  if (!isUuid(params.teacherId)) {
    throw new BookingError("TEACHER_NOT_AVAILABLE", "Teacher not found or not available", 404);
  }
  if (params.rateId !== null && !isUuid(params.rateId)) {
    throw new BookingError("INVALID_RATE", "Invalid rate selected", 400);
  }
  if (!isValidTimeZone(params.studentTimeZone)) {
    throw new BookingError("INVALID_SLOT", "Unrecognised time zone.", 400);
  }
}

async function slotsBetween(params: SearchParams, fromDate: string, toDate: string) {
  validateParams(params);
  if (!isDateKey(fromDate) || !isDateKey(toDate) || toDate < fromDate || daysBetweenDateKeys(fromDate, toDate) > MAX_SEARCH_DAYS) {
    throw new BookingError("INVALID_SLOT", "Choose a valid date range of at most two months.", 400);
  }
  const now = params.now ?? new Date();
  // Student dates map onto at most one teacher date either side.
  const teacherFrom = addDaysToDateKey(fromDate, -1);
  const teacherTo = addDaysToDateKey(toDate, 1);
  const loaded = await loadAvailability(db, params.teacherId, {
    fromDate: teacherFrom,
    toDate: teacherTo,
    now,
    excludeSessionId: params.excludeSessionId,
  });
  assertSearchable(params, loaded);
  const quote = await quoteClassOption(loaded, params.rateId);
  const slots = generateSlots(toEngineInput(loaded, now), {
    fromDate: teacherFrom,
    toDate: teacherTo,
    durationMinutes: quote.durationMinutes,
  })
    .map((s) => ({ slot: s, studentDate: localDateKey(s.startAt, params.studentTimeZone) }))
    .filter((x) => x.studentDate >= fromDate && x.studentDate <= toDate);
  return { loaded, quote, slots };
}

export interface BookableDates {
  teacherTimeZone: string;
  studentTimeZone: string;
  durationMinutes: number;
  coins: number;
  bookingType: ClassOptionQuote["bookingType"];
  /** Student-local dates that have at least one slot. */
  dates: { date: string; slots: number }[];
}

export async function listBookableDates(params: SearchParams, fromDate: string, toDate: string): Promise<BookableDates> {
  const { loaded, quote, slots } = await slotsBetween(params, fromDate, toDate);
  const counts = new Map<string, number>();
  for (const s of slots) counts.set(s.studentDate, (counts.get(s.studentDate) ?? 0) + 1);
  return {
    teacherTimeZone: loaded.timeZone,
    studentTimeZone: params.studentTimeZone,
    durationMinutes: quote.durationMinutes,
    coins: quote.coins,
    bookingType: quote.bookingType,
    dates: [...counts.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, n]) => ({ date, slots: n })),
  };
}

export interface BookableSlots {
  teacherTimeZone: string;
  studentTimeZone: string;
  date: string;
  durationMinutes: number;
  coins: number;
  bookingType: ClassOptionQuote["bookingType"];
  slots: { startAt: string; endAt: string }[];
}

export async function listBookableSlots(params: SearchParams, date: string): Promise<BookableSlots> {
  if (!isDateKey(date)) throw new BookingError("INVALID_SLOT", "Choose a valid date.", 400);
  const { loaded, quote, slots } = await slotsBetween(params, date, date);
  return {
    teacherTimeZone: loaded.timeZone,
    studentTimeZone: params.studentTimeZone,
    date,
    durationMinutes: quote.durationMinutes,
    coins: quote.coins,
    bookingType: quote.bookingType,
    slots: slots.map(({ slot }: { slot: Slot }) => ({ startAt: slot.startAt.toISOString(), endAt: slot.endAt.toISOString() })),
  };
}
