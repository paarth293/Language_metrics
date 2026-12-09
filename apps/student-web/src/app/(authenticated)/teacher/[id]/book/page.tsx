"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, Loader2, Wallet, Clock } from "lucide-react";
import { formatMoney } from "@repo/currency";
import { useJsonResource } from "@repo/ui/useResource";
import { invalidateResource } from "@repo/ui/resource-cache";
import { InlineError, Panel } from "@repo/student-portal";
import { Button } from "@/components/ui/Button";

interface Rate {
  id: string;
  type: string;
  /** Minor units of the teacher's currency (₹212 → 21200) — not coins. */
  amount: number;
  /** Coins held for this rate (1 hour, or the fixed course price); null if unpriceable. */
  coins: number | null;
  currency: string;
  displayAmount: number;
  displayCurrency: string;
}

interface DemoInfo {
  coins: number;
  minutes: number;
  /** False once the student has a non-cancelled demo with this teacher. */
  available: boolean;
}

/** Radio value for the demo option, which has no rate id of its own. */
const DEMO = "DEMO";

interface TeacherInfo {
  name: string;
  language: string | null;
}

export default function BookClassPage() {
  const params = useParams();
  const teacherId = params.id as string;

  const [selectedRate, setSelectedRate] = useState<string>("");
  const [slotStart, setSlotStart] = useState<string>("");
  const [booking, setBooking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  // Two cached keys fetched side by side, where this used to await the
  // teacher before even starting the wallet request. The teacher key is the
  // same one the profile page next door uses, so arriving from there needs no
  // request at all.
  const teacherResource = useJsonResource<{ teacher: TeacherInfo; rates: Rate[]; demo?: DemoInfo | null }>(
    `/api/students/teacher/${teacherId}`,
    { staleMs: 120_000 }
  );
  // The balance gates the booking button, so it is kept tight and revalidated
  // on a tab resume.
  const walletResource = useJsonResource<{ balance: number }>("/api/students/wallet", { staleMs: 10_000 });

  const teacher = teacherResource.data?.teacher ?? null;
  const rates = useMemo(() => teacherResource.data?.rates ?? [], [teacherResource.data]);
  const demo = teacherResource.data?.demo ?? null;
  const balance = walletResource.data?.balance ?? 0;

  // The default selection is chosen once, from the first payload: re-running
  // it on a background refresh would move the student's choice under them.
  const defaulted = useRef(false);
  useEffect(() => {
    if (defaulted.current || !teacherResource.data) return;
    defaulted.current = true;
    // "Book Demo" links arrive with ?option=demo; otherwise keep the first rate.
    const wantsDemo = new URLSearchParams(window.location.search).get("option") === "demo";
    /* eslint-disable react-hooks/set-state-in-effect -- the default selection
       can only be chosen once the rates arrive, and the ref above makes sure
       it happens exactly once rather than on every refresh. */
    if (demo?.available && (wantsDemo || rates.length === 0)) {
      setSelectedRate(DEMO);
    } else if (rates.length > 0) {
      setSelectedRate(rates[0]!.id);
    }
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [teacherResource.data, demo, rates]);

  const handleBook = async () => {
    if (!selectedRate || !slotStart) return;
    setBooking(true);
    setError(null);

    const parsedStart = new Date(slotStart);
    if (parsedStart <= new Date()) {
      setError("The selected time must be in the future.");
      setBooking(false);
      return;
    }

    try {
      const res = await fetch(`/api/students/teacher/${teacherId}/book`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(
          selectedRate === DEMO
            ? { demo: true, slotStart: parsedStart.toISOString() }
            : { rateId: selectedRate, slotStart: parsedStart.toISOString() }
        ),
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.error || "Booking failed");
        return;
      }

      setSuccess(true);
      // The booking spends coins and shows up in classes and the dashboard.
      invalidateResource("/api/students/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Booking failed");
    } finally {
      setBooking(false);
    }
  };

  // A spinner only while the teacher has never loaded; the wallet arriving
  // later just enables the button.
  if (teacherResource.isLoading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]" role="status" aria-label="Loading">
        <Loader2 className="w-8 h-8 text-brand animate-spin" />
      </div>
    );
  }

  if (success) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <Panel className="w-full max-w-md p-8 text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-xl bg-trust/10">
            <CheckCircle2 className="h-7 w-7 text-trust" />
          </div>
          <h1 className="lm-page-title mb-2">Class booked</h1>
          <p className="mb-6 text-[13px] leading-relaxed text-text-muted">
            Your class with {teacher?.name} has been confirmed. Check your schedule for details.
          </p>
          <div className="flex flex-col gap-2">
            <Button asChild size="lg" className="w-full">
              <Link href="/classes">View my classes</Link>
            </Button>
            <Button asChild variant="ghost" size="lg" className="w-full">
              <Link href="/dashboard">Back to dashboard</Link>
            </Button>
          </div>
        </Panel>
      </div>
    );
  }

  const selectedPrice =
    selectedRate === DEMO ? demo?.coins : rates.find((r) => r.id === selectedRate)?.coins ?? undefined;
  const canAfford = selectedPrice !== undefined && balance >= selectedPrice;

  // Nothing to book against: say so rather than rendering an empty form.
  if (!teacher) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="text-center">
          <h1 className="mb-1 text-[17px] font-bold text-text">
            {teacherResource.error ? "Couldn’t load this teacher" : "Teacher not found"}
          </h1>
          <p className="mb-4 text-[13px] text-text-muted">Go back to the list and pick another teacher.</p>
          <Button asChild variant="outline">
            <Link href="/discover">Back to Discover</Link>
          </Button>
        </div>
      </div>
    );
  }

  const optionClass = (state: "selected" | "idle" | "disabled") =>
    `flex items-center justify-between gap-3 rounded-lg border-2 p-4 transition-colors focus-within:ring-2 focus-within:ring-brand/40 ${
      state === "selected"
        ? "cursor-pointer border-brand bg-brand/[0.07]"
        : state === "disabled"
          ? "cursor-not-allowed border-border bg-surface-inset"
          : "cursor-pointer border-border-strong bg-surface hover:border-brand/60"
    }`;

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <Link
        href={`/teacher/${teacherId}`}
        className="inline-flex min-h-8 items-center gap-2 text-[13px] font-medium text-text-muted transition-colors hover:text-text focus-ring rounded-md"
      >
        <ArrowLeft className="h-4 w-4" /> Back to profile
      </Link>

      <Panel className="p-6 md:p-8">
        <h1 className="lm-page-title">Book a class</h1>
        <p className="mb-6 mt-1.5 text-[13px] text-text-muted">
          Book a class with <strong className="font-semibold text-text">{teacher?.name}</strong> (
          {teacher?.language || "Language Teacher"})
        </p>

        {/* Start Time Selection */}
        <div className="mb-6 space-y-2">
          <label htmlFor="book-start" className="text-[13px] font-semibold text-text">
            Select start time
          </label>
          <div className="flex items-center gap-2 rounded-lg border border-border bg-surface-inset p-3 transition-colors focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/35">
            <Clock className="h-5 w-5 shrink-0 text-text-muted" />
            <input
              id="book-start"
              type="datetime-local"
              className="w-full min-w-0 bg-transparent text-[14px] text-text outline-none"
              value={slotStart}
              onChange={(e) => setSlotStart(e.target.value)}
              min={new Date(new Date().getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16)}
            />
          </div>
        </div>

        {/* Rate Selection */}
        <fieldset className="mb-6 space-y-2.5">
          <legend className="mb-2 text-[13px] font-semibold text-text">Choose a class</legend>
          {demo && (
            <label className={optionClass(!demo.available ? "disabled" : selectedRate === DEMO ? "selected" : "idle")}>
              <div className="flex items-center gap-3">
                <input
                  type="radio"
                  name="rate"
                  value={DEMO}
                  checked={selectedRate === DEMO}
                  disabled={!demo.available}
                  onChange={() => setSelectedRate(DEMO)}
                  className="h-4 w-4 accent-brand"
                />
                <div>
                  <div className={`text-[14px] font-semibold ${demo.available ? "text-text" : "text-text-muted"}`}>Demo class</div>
                  <div className="text-[12px] text-text-muted">
                    {demo.available
                      ? `${demo.minutes} min · one per teacher`
                      : "Already booked with this teacher"}
                  </div>
                </div>
              </div>
              <div className={`text-right text-[14px] font-bold tabular-nums ${demo.available ? "text-brand" : "text-text-muted"}`}>
                {demo.coins} coins
              </div>
            </label>
          )}
          {rates.map((rate) => (
            <label key={rate.id} className={optionClass(selectedRate === rate.id ? "selected" : "idle")}>
              <div className="flex items-center gap-3">
                <input
                  type="radio"
                  name="rate"
                  value={rate.id}
                  checked={selectedRate === rate.id}
                  onChange={() => setSelectedRate(rate.id)}
                  className="h-4 w-4 accent-brand"
                />
                <div>
                  <div className="text-[14px] font-semibold capitalize text-text">{rate.type.toLowerCase()} rate</div>
                  <div className="text-[12px] text-text-muted">{rate.type === "HOURLY" ? "Per hour" : "Per course"}</div>
                </div>
              </div>
              <div className="text-right">
                <div className="text-[14px] font-bold tabular-nums text-brand">{rate.coins ?? "—"} coins</div>
                <div className="text-[12px] text-text-muted">≈ {formatMoney(rate.displayAmount, rate.displayCurrency)}</div>
              </div>
            </label>
          ))}
        </fieldset>

        {/* Balance Check */}
        <div className="mb-5 flex items-center justify-between rounded-lg border border-border bg-surface-inset p-4">
          <div className="flex items-center gap-2 text-[13px] text-text-muted">
            <Wallet className="h-4 w-4" /> Your balance
          </div>
          <span className={`text-[15px] font-bold tabular-nums ${canAfford ? "text-trust" : "text-alert"}`}>
            {balance} coins
          </span>
        </div>

        {!canAfford && selectedPrice !== undefined && (
          <InlineError className="mb-5">You need {selectedPrice} coins. Top up your wallet to book.</InlineError>
        )}

        {error && <InlineError className="mb-5">{error}</InlineError>}

        <Button
          onClick={handleBook}
          disabled={!canAfford || booking || !selectedRate || !slotStart}
          isLoading={booking}
          size="lg"
          className="w-full"
        >
          {booking ? "Booking…" : "Confirm booking"}
        </Button>
      </Panel>
    </div>
  );
}
