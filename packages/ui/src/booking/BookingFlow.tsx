"use client";

/**
 * Book a class from the teacher's own availability.
 *
 *   1 Class type  →  2 Date  →  3 Time  →  summary  →  pay
 *
 * The student never types a date or time. Every date and slot shown here comes
 * from the server's availability engine, in the STUDENT's time zone; the server
 * re-checks the slot when it is reserved and again when it is paid for, so
 * nothing on this screen is trusted as a promise.
 *
 * Shared by student-web and teacher-web, so both apps book identically.
 */
import * as React from "react";
import {
  AlertCircle,
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Globe2,
  Loader2,
  Timer,
  Wallet,
} from "lucide-react";
import { cn } from "../cn";
import { Button } from "../Button";
import { useLocalePreferences } from "../locale/LocaleProvider";
import { OtherZoneTime } from "../locale/OtherZoneTime";
import { CurrencySelect, Price, RatesNote } from "../locale/Price";
import {
  addMonths,
  countdown,
  dateKeyInZone,
  formatTime,
  formatTimeRange,
  longDate,
  monthGrid,
  monthTitle,
  newIdempotencyKey,
  weekdayInitials,
  zoneLabel,
} from "./slot-format";

export interface ClassOption {
  /** "demo" or a teacher-rate id. */
  id: string;
  title: string;
  subtitle: string;
  /** Coins for a standard class of this type; null if it cannot be priced. */
  coins: number | null;
  /** e.g. "≈ ₹500". */
  secondary?: string;
  disabled?: boolean;
  disabledReason?: string;
}

export interface BookingFlowProps {
  teacherId: string;
  teacherName: string;
  options: ClassOption[];
  initialOptionId?: string;
  /** The student's spendable coins. */
  balance: number;
  fetchImpl?: typeof fetch;
  apiBase?: string;
  walletHref: string;
  classesHref: string;
  dashboardHref: string;
  LinkComponent?: React.ComponentType<{ href: string; className?: string; children: React.ReactNode }>;
  /** Called once a class is booked: refresh anything showing coins or classes. */
  onBooked?: () => void;
}

interface DatesResponse {
  teacherTimeZone: string;
  studentTimeZone: string;
  durationMinutes: number;
  coins: number;
  dates: { date: string; slots: number }[];
}
interface SlotsResponse extends Omit<DatesResponse, "dates"> {
  date: string;
  slots: { startAt: string; endAt: string }[];
}
interface Reservation {
  id: string;
  status: string;
  startAt: string;
  endAt: string;
  durationMinutes: number;
  coins: number;
  expiresAt: string;
  teacherName: string;
}
interface ApiError {
  code?: string;
  error?: string;
  required?: number;
  available?: number;
}

const SLOT_GONE = "This slot is no longer available. Please select another time.";
const NO_SLOTS = "No available slots for this date. Please select another date.";

// One function for every render: the loading effect re-runs whenever it changes,
// so a default created inline would refetch in an endless loop.
const defaultFetch: typeof fetch = (input, init) => fetch(input, { credentials: "include", ...init });

/** GET a JSON resource; a response for a URL the caller has moved off never lands. */
function useFetched<T>(url: string | null, fetchImpl: typeof fetch, pollMs?: number) {
  const [state, setState] = React.useState<{ url: string | null; data?: T; error?: ApiError; loading: boolean }>({ url: null, loading: false });
  const [tick, setTick] = React.useState(0);

  React.useEffect(() => {
    if (!url) return;
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a new URL starts a new load
    setState((s) => ({ url, data: s.url === url ? s.data : undefined, error: undefined, loading: true }));
    fetchImpl(url, { credentials: "include" })
      .then(async (res) => {
        const body = (await res.json().catch(() => ({}))) as T & ApiError;
        if (cancelled) return;
        if (!res.ok) setState({ url, error: body, loading: false });
        else setState({ url, data: body, loading: false });
      })
      .catch(() => {
        if (!cancelled) setState({ url, error: { error: "Couldn't load availability. Check your connection." }, loading: false });
      });
    return () => {
      cancelled = true;
    };
  }, [url, fetchImpl, tick]);

  // Refresh in the background so a slot another student just took disappears.
  React.useEffect(() => {
    if (!url || !pollMs) return;
    const refresh = () => {
      if (document.visibilityState === "visible") setTick((t) => t + 1);
    };
    const id = window.setInterval(refresh, pollMs);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [url, pollMs]);

  const current = state.url === url ? state : { url, loading: Boolean(url) } as typeof state;
  return { data: current.data, error: current.error, loading: current.loading, refetch: () => setTick((t) => t + 1) };
}

function StepHeading({ n, title, done, hint }: { n: number; title: string; done?: boolean; hint?: string }) {
  return (
    <div className="mb-3 flex items-center gap-3">
      <span
        className={cn(
          "flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[12px] font-bold tabular-nums",
          done ? "bg-trust text-trust-on" : "bg-surface-inset text-text-muted ring-1 ring-inset ring-border"
        )}
        aria-hidden
      >
        {done ? <CheckCircle2 className="h-4 w-4" /> : n}
      </span>
      <div className="min-w-0">
        <h2 className="text-[15px] font-semibold leading-tight text-text">{title}</h2>
        {hint && <p className="text-[12px] text-text-muted">{hint}</p>}
      </div>
    </div>
  );
}

function InlineAlert({ children, tone = "danger" }: { children: React.ReactNode; tone?: "danger" | "info" }) {
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      className={cn(
        "flex items-start gap-2 rounded-xl p-3 text-[13px]",
        tone === "danger" ? "bg-danger/10 text-danger" : "bg-surface-inset text-text-muted"
      )}
    >
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{children}</span>
    </div>
  );
}

export function BookingFlow({
  teacherId,
  teacherName,
  options,
  initialOptionId,
  balance,
  fetchImpl = defaultFetch,
  apiBase = "/api/students",
  walletHref,
  classesHref,
  dashboardHref,
  LinkComponent,
  onBooked,
}: BookingFlowProps) {
  const A: React.ElementType = LinkComponent ?? "a";
  // The zone saved in the student's preferences, else this device's.
  const zone = useLocalePreferences().timeZone;
  const locale = undefined;

  const firstUsable = options.find((o) => !o.disabled)?.id ?? "";
  const [optionId, setOptionId] = React.useState(initialOptionId && options.some((o) => o.id === initialOptionId && !o.disabled) ? initialOptionId : firstUsable);
  const option = options.find((o) => o.id === optionId);

  const today = React.useMemo(() => dateKeyInZone(new Date(), zone), [zone]);
  const todayParts = today.split("-").map(Number);
  const [view, setView] = React.useState({ year: todayParts[0]!, month: todayParts[1]! });
  const [selectedDate, setSelectedDate] = React.useState<string | null>(null);
  const [selectedSlot, setSelectedSlot] = React.useState<{ startAt: string; endAt: string } | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  const [phase, setPhase] = React.useState<"choose" | "paying" | "done">("choose");
  const [reservation, setReservation] = React.useState<Reservation | null>(null);
  const [busy, setBusy] = React.useState<"reserve" | "pay" | null>(null);
  const [error, setError] = React.useState<ApiError | null>(null);
  const [now, setNow] = React.useState(() => Date.now());
  const keys = React.useRef(new Map<string, string>());
  // Kept for the payment and confirmation steps, which no longer load slots.
  const [teacherZone, setTeacherZone] = React.useState<string | null>(null);

  // The visible month's grid, clamped so we never ask for the past.
  const grid = React.useMemo(() => monthGrid(view.year, view.month), [view]);
  const gridStart = grid[0]![0]!.key;
  const gridEnd = grid[grid.length - 1]![6]!.key;
  const from = gridStart < today ? today : gridStart;
  const classType = optionId === "demo" ? "demo" : optionId;
  const q = (extra: string) => `tz=${encodeURIComponent(zone)}&classType=${encodeURIComponent(classType)}${extra}`;

  const datesUrl = optionId && gridEnd >= today ? `${apiBase}/teacher/${teacherId}/availability/dates?${q(`&from=${from}&to=${gridEnd}`)}` : null;
  const dates = useFetched<DatesResponse>(phase === "choose" ? datesUrl : null, fetchImpl, 60_000);
  const slotsUrl = optionId && selectedDate ? `${apiBase}/teacher/${teacherId}/availability/slots?${q(`&date=${selectedDate}`)}` : null;
  const slots = useFetched<SlotsResponse>(phase === "choose" ? slotsUrl : null, fetchImpl, 30_000);

  const available = React.useMemo(() => new Map((dates.data?.dates ?? []).map((d) => [d.date, d.slots])), [dates.data]);
  const slotList = React.useMemo(() => slots.data?.slots ?? [], [slots.data]);

  // A slot another student takes while this one is open must not stay selected.
  React.useEffect(() => {
    if (!selectedSlot || !slots.data || slots.data.date !== selectedDate) return;
    if (!slotList.some((s) => s.startAt === selectedSlot.startAt)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the list changed under the selection
      setSelectedSlot(null);
      setNotice(SLOT_GONE);
    }
  }, [slotList, slots.data, selectedDate, selectedSlot]);

  // Hold countdown.
  React.useEffect(() => {
    if (phase !== "paying") return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [phase]);

  const hold = reservation ? countdown(new Date(reservation.expiresAt).getTime(), now) : null;
  const holdExpired = phase === "paying" && hold !== null && hold.seconds === 0;

  const chooseOption = (id: string) => {
    if (id === optionId) return;
    setOptionId(id);
    // The available dates depend on the class length, so start the picking over.
    setSelectedDate(null);
    setSelectedSlot(null);
    setNotice(null);
    setError(null);
  };

  const pickDate = (key: string) => {
    setSelectedDate(key);
    setSelectedSlot(null);
    setNotice(null);
    setError(null);
  };

  const goMonth = (delta: number) => setView((v) => addMonths(v.year, v.month, delta));
  const canGoBack = view.year * 12 + view.month > todayParts[0]! * 12 + todayParts[1]!;
  const canGoForward = view.year * 12 + view.month < todayParts[0]! * 12 + todayParts[1]! + 12;

  const releaseHeld = (id: string) => {
    void fetchImpl(`${apiBase}/reservations/${id}`, { method: "DELETE", credentials: "include" }).catch(() => {});
  };

  const backToChoosing = (message?: string) => {
    if (reservation && phase === "paying" && !holdExpired) releaseHeld(reservation.id);
    setReservation(null);
    setPhase("choose");
    setSelectedSlot(null);
    setError(null);
    setNotice(message ?? null);
    dates.refetch();
    slots.refetch();
  };

  const continueToPayment = async () => {
    if (!selectedSlot || !option) return;
    setBusy("reserve");
    setError(null);
    setNotice(null);
    const mapKey = `${optionId}|${selectedSlot.startAt}`;
    let key = keys.current.get(mapKey);
    if (!key) {
      key = newIdempotencyKey();
      keys.current.set(mapKey, key);
    }
    try {
      const res = await fetchImpl(`${apiBase}/teacher/${teacherId}/reservations`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": key },
        credentials: "include",
        body: JSON.stringify({ classType, slotStart: selectedSlot.startAt, timeZone: zone }),
      });
      const body = (await res.json().catch(() => ({}))) as { reservation?: Reservation } & ApiError;
      if (!res.ok || !body.reservation) {
        if (body.code === "RESERVATION_EXPIRED" || body.code === "IDEMPOTENCY_CONFLICT") keys.current.delete(mapKey);
        if (body.code === "SLOT_TAKEN") {
          setSelectedSlot(null);
          slots.refetch();
          dates.refetch();
          setError({ ...body, error: SLOT_GONE });
        } else {
          setError(body.error ? body : { error: "Couldn't hold this slot. Please try again." });
        }
        return;
      }
      setReservation(body.reservation);
      setTeacherZone(slots.data?.teacherTimeZone ?? dates.data?.teacherTimeZone ?? null);
      setNow(Date.now());
      setPhase("paying");
    } catch {
      setError({ error: "Couldn't reach the server. Check your connection and try again." });
    } finally {
      setBusy(null);
    }
  };

  const pay = async () => {
    if (!reservation) return;
    setBusy("pay");
    setError(null);
    try {
      const res = await fetchImpl(`${apiBase}/reservations/${reservation.id}/confirm`, {
        method: "POST",
        credentials: "include",
      });
      const body = (await res.json().catch(() => ({}))) as ApiError;
      if (!res.ok) {
        if (body.code === "RESERVATION_EXPIRED") {
          backToChoosing("Your hold on that slot ran out. Please select a time again.");
          return;
        }
        if (body.code === "SLOT_TAKEN") {
          setReservation(null);
          setPhase("choose");
          setSelectedSlot(null);
          setError({ ...body, error: SLOT_GONE });
          slots.refetch();
          dates.refetch();
          return;
        }
        setError(body);
        return;
      }
      setPhase("done");
      onBooked?.();
    } catch {
      setError({ error: "Couldn't reach the server. Your class has not been booked. Please try again." });
    } finally {
      setBusy(null);
    }
  };

  // ── Done ────────────────────────────────────────────────────────────────
  if (phase === "done" && reservation) {
    return (
      <div className="mx-auto w-full max-w-md rounded-2xl border border-border bg-surface p-8 text-center" role="status">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-trust/10">
          <CheckCircle2 className="h-7 w-7 text-trust" />
        </div>
        <h1 className="mb-1 text-2xl font-bold text-text">Class booked</h1>
        <p className="mb-5 text-[14px] text-text-muted">Your class with {teacherName} is confirmed.</p>
        <dl className="mb-6 space-y-2 rounded-xl bg-surface-inset p-4 text-left text-[13px]">
          <Row label="Date" value={longDate(dateKeyInZone(new Date(reservation.startAt), zone), locale)} />
          <Row label="Time" value={formatTimeRange(reservation.startAt, reservation.endAt, zone, locale)} />
          <Row label="Time zone" value={zoneLabel(zone, new Date(reservation.startAt))} />
          <Row label="Coins reserved" value={`${reservation.coins}`} />
          <Row label="Value" value={<Price inrPaise={reservation.coins * 100} />} />
        </dl>
        <div className="-mt-4 mb-5 text-left">
          <OtherZoneTime at={reservation.startAt} timeZone={teacherZone} who="teacher" />
        </div>
        <div className="flex flex-col gap-2">
          <Button asChild size="lg" className="w-full">
            <A href={classesHref}>View my classes</A>
          </Button>
          <Button asChild variant="ghost" size="lg" className="w-full">
            <A href={dashboardHref}>Back to dashboard</A>
          </Button>
        </div>
      </div>
    );
  }

  // ── Payment ─────────────────────────────────────────────────────────────
  if (phase === "paying" && reservation) {
    const short = balance < reservation.coins;
    return (
      <div className="mx-auto w-full max-w-lg space-y-4">
        <div className="rounded-2xl border border-border bg-surface p-5 sm:p-6">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h1 className="text-xl font-bold text-text">Confirm and pay</h1>
            {holdExpired ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-danger/10 px-3 py-1 text-[12px] font-semibold text-danger">
                <Timer className="h-3.5 w-3.5" /> Hold expired
              </span>
            ) : (
              <span
                className="inline-flex items-center gap-1.5 rounded-full bg-brand/10 px-3 py-1 text-[12px] font-semibold tabular-nums text-brand"
                role="timer"
                aria-label={`Slot held for ${hold?.text}`}
              >
                <Timer className="h-3.5 w-3.5" /> {hold?.text}
              </span>
            )}
          </div>

          <dl className="mb-4 space-y-2 rounded-xl bg-surface-inset p-4 text-[13px]">
            <Row label="Teacher" value={teacherName} />
            <Row label="Class" value={option?.title ?? "Class"} />
            <Row label="Date" value={longDate(dateKeyInZone(new Date(reservation.startAt), zone), locale)} />
            <Row label="Start" value={formatTime(reservation.startAt, zone, locale)} />
            <Row label="End" value={formatTime(reservation.endAt, zone, locale)} />
            <Row label="Duration" value={`${reservation.durationMinutes} minutes`} />
            <Row label="Time zone" value={zoneLabel(zone, new Date(reservation.startAt))} />
          </dl>
          <div className="-mt-2 mb-4">
            <OtherZoneTime at={reservation.startAt} timeZone={teacherZone} who="teacher" />
          </div>

          <div className="mb-4 rounded-xl border border-border p-4">
            <div className="flex items-center justify-between text-[14px]">
              <span className="font-medium text-text">Total</span>
              <span className="text-lg font-bold text-brand">{reservation.coins} coins</span>
            </div>
            <div className="mt-1 flex items-center justify-between text-[13px] text-text-muted">
              <span>Value (1 coin = ₹1)</span>
              <Price inrPaise={reservation.coins * 100} className="font-semibold text-text" />
            </div>
            <RatesNote className="mt-1" settles="Coins are bought in INR." />
            <div className="mt-2 flex items-center justify-between text-[13px] text-text-muted">
              <span className="inline-flex items-center gap-1.5">
                <Wallet className="h-4 w-4" /> Your balance
              </span>
              <span className={cn("font-semibold tabular-nums", short ? "text-danger" : "text-trust")}>{balance} coins</span>
            </div>
            <p className="mt-3 text-[12px] leading-relaxed text-text-subtle">
              Coins are held now and you are only charged for the minutes you are taught. A cancellation inside the free window returns them in full.
            </p>
          </div>

          {error && <div className="mb-3"><InlineAlert>{error.error ?? "Something went wrong."}</InlineAlert></div>}
          {short && !holdExpired && (
            <div className="mb-3">
              <InlineAlert>
                You need {reservation.coins - balance} more coins. Your slot stays held while you{" "}
                <A href={walletHref} className="font-semibold underline">top up your wallet</A>, then come back to finish.
              </InlineAlert>
            </div>
          )}

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
            <Button variant="outline" onClick={() => backToChoosing()} disabled={busy === "pay"}>
              <ArrowLeft className="h-4 w-4" /> Choose another time
            </Button>
            {holdExpired ? (
              <Button onClick={() => backToChoosing("Your hold on that slot ran out. Please select a time again.")}>Pick a time again</Button>
            ) : (
              <Button onClick={() => void pay()} disabled={busy === "pay" || short}>
                {busy === "pay" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wallet className="h-4 w-4" />}
                Pay {reservation.coins} coins
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ── Choose ──────────────────────────────────────────────────────────────
  const datesError = dates.error && !dates.data ? dates.error : null;
  const dayNames = weekdayInitials(locale);
  const teacherZoneDiffers = slots.data?.teacherTimeZone && slots.data.teacherTimeZone !== zone;

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      {/* 1 — class type */}
      <section className="rounded-2xl border border-border bg-surface p-5 sm:p-6" aria-labelledby="step-class">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <StepHeading n={1} title="Choose a class" done={Boolean(option)} />
          <CurrencySelect />
        </div>
        <div role="radiogroup" aria-labelledby="step-class" className="space-y-2.5">
          {options.map((o) => {
            const selected = o.id === optionId;
            return (
              <button
                key={o.id}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={o.disabled}
                onClick={() => chooseOption(o.id)}
                className={cn(
                  "flex w-full items-center justify-between gap-4 rounded-xl border-2 p-4 text-left transition-colors focus-ring",
                  o.disabled
                    ? "cursor-not-allowed border-border opacity-50"
                    : selected
                      ? "border-brand bg-brand/5"
                      : "border-border hover:border-brand/50"
                )}
              >
                <span className="flex min-w-0 items-center gap-3">
                  <span
                    aria-hidden
                    className={cn("flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2", selected ? "border-brand" : "border-border-strong")}
                  >
                    {selected && <span className="h-2 w-2 rounded-full bg-brand" />}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[14px] font-medium text-text">{o.title}</span>
                    <span className="block text-[12px] text-text-muted">{o.disabled && o.disabledReason ? o.disabledReason : o.subtitle}</span>
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block text-[14px] font-bold text-brand">{o.coins === null ? "—" : `${o.coins} coins`}</span>
                  {o.secondary ? (
                    <span className="block text-[11px] text-text-muted">{o.secondary}</span>
                  ) : (
                    o.coins !== null && <Price inrPaise={o.coins * 100} className="block text-[11px] text-text-muted" estimateClassName="text-[1em]" />
                  )}
                </span>
              </button>
            );
          })}
        </div>
        <RatesNote className="mt-3" settles="Coins are bought in INR." />
      </section>

      {/* 2 + 3 — date and time */}
      <section className="rounded-2xl border border-border bg-surface p-5 sm:p-6" aria-label="Date and time">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <p className="inline-flex items-center gap-1.5 text-[12px] text-text-muted">
            <Globe2 className="h-3.5 w-3.5" aria-hidden />
            Times shown in <span className="font-semibold text-text">{zoneLabel(zone)}</span>
          </p>
          {dates.data && (
            <p className="inline-flex items-center gap-1.5 text-[12px] text-text-muted">
              <Clock className="h-3.5 w-3.5" aria-hidden /> {dates.data.durationMinutes}-minute class
            </p>
          )}
        </div>

        <div className="grid gap-6 md:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
          <div>
            <StepHeading n={2} title="Pick a date" done={Boolean(selectedDate)} />
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-[14px] font-semibold text-text" aria-live="polite">{monthTitle(view.year, view.month, locale)}</h3>
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => goMonth(-1)}
                  disabled={!canGoBack}
                  aria-label="Previous month"
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-text-muted transition-colors hover:bg-surface-inset hover:text-text focus-ring disabled:opacity-30"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => goMonth(1)}
                  disabled={!canGoForward}
                  aria-label="Next month"
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-text-muted transition-colors hover:bg-surface-inset hover:text-text focus-ring disabled:opacity-30"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="mb-1 grid grid-cols-7 text-center text-[11px] font-semibold uppercase tracking-wide text-text-subtle" aria-hidden>
              {dayNames.map((d) => (
                <span key={d} className="py-1">{d.slice(0, 2)}</span>
              ))}
            </div>
            <div className={cn("grid grid-cols-7 gap-1 transition-opacity", dates.loading && !dates.data && "opacity-50")} role="group" aria-label="Choose a date" aria-busy={dates.loading}>
              {grid.flat().map((cell) => {
                const count = available.get(cell.key) ?? 0;
                const isPast = cell.key < today;
                const enabled = !isPast && count > 0 && cell.inMonth;
                const selected = cell.key === selectedDate;
                return (
                  <button
                    key={cell.key}
                    type="button"
                    disabled={!enabled}
                    aria-pressed={enabled ? selected : undefined}
                    aria-label={`${longDate(cell.key, locale)}${enabled ? `, ${count} ${count === 1 ? "slot" : "slots"} available` : ", unavailable"}`}
                    onClick={() => pickDate(cell.key)}
                    className={cn(
                      "relative flex aspect-square min-h-9 flex-col items-center justify-center rounded-lg text-[13px] font-medium tabular-nums transition-colors focus-ring",
                      !cell.inMonth && "invisible",
                      selected
                        ? "bg-brand text-brand-on dark:text-navy"
                        : enabled
                          ? "bg-brand/10 text-text hover:bg-brand/20"
                          : "cursor-not-allowed text-text-disabled line-through decoration-transparent",
                      cell.key === today && !selected && "ring-1 ring-inset ring-border-strong"
                    )}
                  >
                    {cell.day}
                    {enabled && !selected && <span className="absolute bottom-1 h-1 w-1 rounded-full bg-brand" aria-hidden />}
                  </button>
                );
              })}
            </div>
            {datesError ? (
              <div className="mt-3"><InlineAlert>{datesError.error ?? "Couldn't load availability."}</InlineAlert></div>
            ) : dates.data && dates.data.dates.length === 0 && !dates.loading ? (
              <p className="mt-3 text-[12px] text-text-muted">
                {teacherName} has no open dates this month for a {dates.data.durationMinutes}-minute class. Try the next month or another class type.
              </p>
            ) : null}
          </div>

          <div aria-live="polite">
            <StepHeading n={3} title="Pick a time" done={Boolean(selectedSlot)} hint={selectedDate ? undefined : "Choose a date first"} />
            {selectedDate && (
              <>
                <p className="mb-3 text-[13px] font-semibold text-text">{longDate(selectedDate, locale)} — Available slots</p>
                {slots.loading && !slots.data ? (
                  <div className="grid grid-cols-2 gap-2" aria-busy>
                    {Array.from({ length: 6 }, (_, i) => (
                      <div key={i} className="h-12 animate-pulse rounded-xl bg-surface-inset" />
                    ))}
                  </div>
                ) : slots.error && !slots.data ? (
                  <InlineAlert>{slots.error.error ?? "Couldn't load slots."}</InlineAlert>
                ) : slotList.length === 0 ? (
                  <p className="rounded-xl bg-surface-inset p-4 text-[13px] text-text-muted">{NO_SLOTS}</p>
                ) : (
                  <div role="radiogroup" aria-label={`Available slots on ${longDate(selectedDate, locale)}`} className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
                    {slotList.map((s) => {
                      const selected = selectedSlot?.startAt === s.startAt;
                      return (
                        <button
                          key={s.startAt}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          onClick={() => {
                            setSelectedSlot(s);
                            setNotice(null);
                            setError(null);
                          }}
                          className={cn(
                            "rounded-xl border px-3 py-3 text-center text-[13px] font-semibold tabular-nums transition-colors focus-ring",
                            selected
                              ? "border-brand bg-brand text-brand-on dark:text-navy"
                              : "border-border bg-surface text-text hover:border-brand/60 hover:bg-brand/5"
                          )}
                        >
                          {formatTimeRange(s.startAt, s.endAt, zone, locale)}
                        </button>
                      );
                    })}
                  </div>
                )}
                {teacherZoneDiffers && slotList.length > 0 && (
                  <p className="mt-3 text-[11px] text-text-subtle">
                    {teacherName} teaches in {zoneLabel(slots.data!.teacherTimeZone)}. These times are converted to yours.
                  </p>
                )}
                {selectedSlot && (
                  <div className="mt-2">
                    <OtherZoneTime at={selectedSlot.startAt} timeZone={slots.data?.teacherTimeZone} who="teacher" />
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </section>

      {notice && <InlineAlert>{notice}</InlineAlert>}
      {error && <InlineAlert>{error.error ?? "Something went wrong."}</InlineAlert>}

      {/* Summary */}
      {selectedSlot && option && selectedDate && (
        <section className="rounded-2xl border border-brand/40 bg-surface p-5 sm:p-6" aria-label="Booking summary">
          <div className="mb-3 flex items-center gap-2">
            <CalendarDays className="h-4 w-4 text-brand" aria-hidden />
            <h2 className="text-[15px] font-semibold text-text">Your booking</h2>
          </div>
          <dl className="mb-4 grid gap-2 rounded-xl bg-surface-inset p-4 text-[13px] sm:grid-cols-2">
            <Row label="Teacher" value={teacherName} />
            <Row label="Class" value={option.title} />
            <Row label="Date" value={longDate(selectedDate, locale)} />
            <Row label="Time" value={formatTimeRange(selectedSlot.startAt, selectedSlot.endAt, zone, locale)} />
            <Row label="Duration" value={`${slots.data?.durationMinutes ?? dates.data?.durationMinutes ?? "—"} minutes`} />
            <Row label="Time zone" value={zoneLabel(zone, new Date(selectedSlot.startAt))} />
            <Row label="Total" value={`${slots.data?.coins ?? option.coins ?? "—"} coins`} strong />
            {(slots.data?.coins ?? option.coins) != null && (
              <Row label="Value" value={<Price inrPaise={(slots.data?.coins ?? option.coins)! * 100} />} />
            )}
            <Row label="Your balance" value={`${balance} coins`} />
          </dl>
          <Button size="lg" className="w-full sm:w-auto" onClick={() => void continueToPayment()} disabled={busy === "reserve"}>
            {busy === "reserve" ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Continue to payment
          </Button>
          <p className="mt-2 text-[12px] text-text-subtle">We&apos;ll hold this slot for 10 minutes while you pay.</p>
        </section>
      )}
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: React.ReactNode; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-text-muted">{label}</dt>
      <dd className={cn("text-right text-text", strong ? "font-bold text-brand" : "font-medium")}>{value}</dd>
    </div>
  );
}
