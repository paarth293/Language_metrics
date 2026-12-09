"use client";

import React, { useMemo } from "react";
import { useParams, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Loader2 } from "lucide-react";
import { formatMoney } from "@repo/currency";
import { useJsonResource } from "@repo/ui/useResource";
import { invalidateResource } from "@repo/ui/resource-cache";
import { BookingFlow, type ClassOption } from "@repo/ui/booking/BookingFlow";
import { fetchWithRefresh } from "@/lib/fetch-with-refresh";

interface Rate {
  id: string;
  type: string;
  /** Coins held for this rate (1 hour, or the fixed course price); null if unpriceable. */
  coins: number | null;
  displayAmount: number;
  displayCurrency: string;
}

interface DemoInfo {
  coins: number;
  minutes: number;
  /** False once the student has a non-cancelled demo with this teacher. */
  available: boolean;
}

interface TeacherInfo {
  name: string;
  language: string | null;
}

/** Writes can outlast the 15-minute access token, so refresh on a 401. */
const bookingFetch: typeof fetch = (input, init) => fetchWithRefresh(String(input), init);

function SoftLink({ href, className, children }: { href: string; className?: string; children: React.ReactNode }) {
  return (
    <Link href={href} className={className}>
      {children}
    </Link>
  );
}

/**
 * Book a class: class type → available date → available slot → pay.
 * The date and time come from the teacher's availability, never from a free
 * text field; see @repo/ui/booking/BookingFlow.
 */
export default function BookClassPage() {
  const params = useParams();
  const search = useSearchParams();
  const teacherId = params.id as string;

  // The teacher key is shared with the profile page next door, so arriving
  // from there needs no request at all.
  const teacherResource = useJsonResource<{ teacher: TeacherInfo; rates: Rate[]; demo?: DemoInfo | null }>(
    `/api/students/teacher/${teacherId}`,
    { staleMs: 120_000 }
  );
  // The balance gates the pay button, so it is kept tight.
  const walletResource = useJsonResource<{ balance: number }>("/api/students/wallet", { staleMs: 10_000 });

  const teacher = teacherResource.data?.teacher ?? null;
  const rates = teacherResource.data?.rates;
  const demo = teacherResource.data?.demo ?? null;

  const options = useMemo<ClassOption[]>(() => {
    const out: ClassOption[] = [];
    if (demo) {
      out.push({
        id: "demo",
        title: "Demo class",
        subtitle: demo.available ? `${demo.minutes} min · one per teacher` : "Already booked with this teacher",
        coins: demo.coins,
        disabled: !demo.available,
        disabledReason: "Already booked with this teacher",
      });
    }
    for (const rate of rates ?? []) {
      out.push({
        id: rate.id,
        title: `${rate.type.charAt(0)}${rate.type.slice(1).toLowerCase()} class`,
        subtitle: rate.type === "HOURLY" ? "Per hour" : "Per course",
        coins: rate.coins,
        secondary: `≈ ${formatMoney(rate.displayAmount, rate.displayCurrency)}`,
      });
    }
    return out;
  }, [demo, rates]);

  if (teacherResource.isLoading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center" role="status" aria-label="Loading">
        <Loader2 className="h-8 w-8 animate-spin text-brand" />
      </div>
    );
  }

  if (!teacher) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="text-center">
          <h1 className="mb-1 text-[17px] font-bold text-text">
            {teacherResource.error ? "Couldn’t load this teacher" : "Teacher not found"}
          </h1>
          <p className="mb-4 text-[13px] text-text-muted">Go back to the list and pick another teacher.</p>
          <Link
            href="/student/discover"
            className="inline-flex h-10 items-center rounded-lg border border-border-strong px-4 text-[13px] font-semibold text-text hover:bg-surface-inset focus-ring"
          >
            Back to Discover
          </Link>
        </div>
      </div>
    );
  }

  // "Book demo" links arrive with ?option=demo; otherwise the first usable
  // option is chosen by the flow itself.
  const initialOptionId = search.get("option") === "demo" ? "demo" : undefined;

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <Link
        href={`/student/teacher/${teacherId}`}
        className="inline-flex min-h-8 items-center gap-2 rounded-md text-[13px] font-medium text-text-muted transition-colors hover:text-text focus-ring"
      >
        <ArrowLeft className="h-4 w-4" /> Back to profile
      </Link>

      <BookingFlow
        teacherId={teacherId}
        teacherName={teacher.name}
        options={options}
        initialOptionId={initialOptionId}
        balance={walletResource.data?.balance ?? 0}
        walletHref="/student/wallet"
        classesHref="/student/classes"
        dashboardHref="/student/dashboard"
        LinkComponent={SoftLink}
        fetchImpl={bookingFetch}
        // Booking spends coins and lands in classes and the dashboard.
        onBooked={() => invalidateResource("/api/students/")}
      />
    </div>
  );
}
