"use client";

import React, { useCallback, useState } from "react";
import { AlertCircle, CalendarDays, CheckCircle2, Clock, SlidersHorizontal } from "lucide-react";
import { useJsonResource } from "@repo/ui/useResource";
import { invalidateResource } from "@repo/ui/resource-cache";
import { useLocalePreferences } from "@repo/ui/locale";
import { PageHeader } from "@/components/ui/PageHeader";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import { Tabs, tabId, tabPanelId } from "@/components/ui/Tabs";
import { WeeklyHours } from "@/components/availability/WeeklyHours";
import { Preferences, type Prefs } from "@/components/availability/Preferences";
import { CalendarPanel } from "@/components/availability/CalendarPanel";
import type { DateException, WeeklyInterval } from "@/components/availability/availability-model";

interface AvailabilityResponse {
  timeZone: string;
  timeZoneSaved: boolean;
  weekly: WeeklyInterval[];
  preferences: Prefs;
  exceptions: (DateException & { id: string })[];
}

type Tab = "calendar" | "weekly" | "preferences";

export default function AvailabilityPage() {
  const [tab, setTab] = useState<Tab>("calendar");
  const [toast, setToast] = useState<string | null>(null);
  const res = useJsonResource<AvailabilityResponse>("/api/teachers/availability", { staleMs: 15_000 });
  const { refresh: refreshPreferences } = useLocalePreferences();

  const saved = useCallback(
    (message: string) => {
      // Students' date pickers and the teacher's own schedule both read this.
      invalidateResource("/api/teachers/availability");
      invalidateResource("/api/teachers/schedule");
      void res.refetch();
      // The time zone may have changed, and every screen reads it from here.
      void refreshPreferences();
      setToast(message);
      setTimeout(() => setToast(null), 3500);
    },
    [res, refreshPreferences]
  );

  const data = res.data;

  return (
    <div className="space-y-6 pb-16">
      <PageHeader
        title="Availability"
        description="Choose when students can book you. They only ever see times that are open here, and a time that's taken is gone for everyone."
      />

      {res.error !== undefined && !data ? (
        <div className="lm-panel flex flex-col items-center gap-3 px-6 py-20 text-center">
          <AlertCircle className="h-8 w-8 text-alert" />
          <p className="text-[15px] font-semibold text-text">We couldn&apos;t load your availability</p>
          <Button variant="outline" size="sm" onClick={() => void res.refetch()}>
            Try again
          </Button>
        </div>
      ) : !data ? (
        <div className="space-y-3" aria-busy="true" aria-label="Loading availability">
          <Skeleton className="h-11 w-80 rounded-xl" />
          <Skeleton className="h-[520px] rounded-xl" />
        </div>
      ) : (
        <>
          <Tabs
            label="Availability sections"
            idPrefix="availability"
            variant="underline"
            value={tab}
            onChange={setTab}
            items={[
              { value: "calendar", label: "Calendar & date changes", icon: CalendarDays },
              { value: "weekly", label: "Weekly hours", icon: Clock },
              { value: "preferences", label: "Booking preferences", icon: SlidersHorizontal },
            ]}
          />
          <div role="tabpanel" id={tabPanelId("availability", tab)} aria-labelledby={tabId("availability", tab)}>
            {tab === "calendar" && (
              <CalendarPanel weekly={data.weekly} exceptions={data.exceptions} timeZone={data.timeZone} onChanged={saved} />
            )}
            {/* Keyed on the saved copy so a refetch after saving resets the draft to what the server holds. */}
            {tab === "weekly" && (
              <WeeklyHours
                key={`${data.timeZone}|${JSON.stringify(data.weekly)}`}
                weekly={data.weekly}
                timeZone={data.timeZone}
                timeZoneSaved={data.timeZoneSaved}
                onSaved={saved}
              />
            )}
            {tab === "preferences" && <Preferences key={JSON.stringify(data.preferences)} initial={data.preferences} onSaved={saved} />}
          </div>
        </>
      )}

      {toast && (
        <div
          role="status"
          className="fixed bottom-[max(1.5rem,env(safe-area-inset-bottom))] left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full bg-text px-4 py-2.5 text-[13px] font-semibold text-bg shadow-lg animate-in fade-in slide-in-from-bottom-2 duration-200"
        >
          <CheckCircle2 className="h-4 w-4 text-trust" /> {toast}
        </div>
      )}
    </div>
  );
}
