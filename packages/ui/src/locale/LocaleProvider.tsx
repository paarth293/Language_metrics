"use client";

/**
 * The signed-in person's time zone, currency and exchange rates, for every
 * screen. Loads them once, follows the device's zone when allowed to, and tells
 * the date helpers which zone to format in.
 *
 * Without a provider (public pages, isolated tests) the hook returns the
 * browser's zone and INR, and nothing is fetched.
 */
import * as React from "react";
import {
  NO_RATES,
  decideZoneSync,
  detectTimeZone,
  resolveDisplayCurrency,
  setViewerTimeZone,
  viewerTimeZone,
  zoneTitle,
  type DisplayPreferences,
  type RateSnapshot,
} from "@repo/localization";
import { invalidateResource } from "../resource-cache";

export interface PreferenceChange {
  currency?: string;
  timeZone?: string;
  timeZoneSource?: "manual" | "automatic" | "detected";
  acknowledgeConflicts?: boolean;
}

export type SaveResult = { ok: true } | { ok: false; error: string; conflicts?: number };

export interface LocaleContextValue {
  /** False outside a provider. */
  provided: boolean;
  preferences: DisplayPreferences | null;
  /** The zone everything is shown in. */
  timeZone: string;
  detectedTimeZone: string | null;
  currency: string;
  rates: RateSnapshot;
  save: (change: PreferenceChange) => Promise<SaveResult>;
  refresh: () => Promise<void>;
}

const LocaleContext = React.createContext<LocaleContextValue | null>(null);

export function useLocalePreferences(): LocaleContextValue {
  const context = React.useContext(LocaleContext);
  return (
    context ?? {
      provided: false,
      preferences: null,
      timeZone: viewerTimeZone(),
      detectedTimeZone: null,
      currency: "INR",
      rates: NO_RATES,
      save: async () => ({ ok: false, error: "Preferences are not available here." }),
      refresh: async () => {},
    }
  );
}

interface Loaded {
  preferences: DisplayPreferences;
  rates: RateSnapshot;
}

const DISMISSED_KEY = "lm.timezone-suggestion-dismissed";

export function LocaleProvider({
  endpoint,
  fetchImpl,
  children,
}: {
  /** "/api/students/preferences" or "/api/teachers/preferences". */
  endpoint: string;
  fetchImpl?: typeof fetch;
  children: React.ReactNode;
}) {
  const request = React.useRef<typeof fetch>(fetchImpl ?? ((input, init) => fetch(input, { credentials: "include", ...init })));
  const [loaded, setLoaded] = React.useState<Loaded | null>(null);
  const [detected, setDetected] = React.useState<string | null>(null);
  const [suggestion, setSuggestion] = React.useState<string | null>(null);

  const patch = React.useCallback(
    async (change: PreferenceChange): Promise<SaveResult> => {
      try {
        const res = await request.current(endpoint, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify(change),
        });
        const body = (await res.json().catch(() => ({}))) as Partial<Loaded> & { error?: string; conflicts?: unknown[] };
        if (!res.ok || !body.preferences) {
          return { ok: false, error: body.error ?? "Couldn't save your preferences.", conflicts: body.conflicts?.length };
        }
        setLoaded({ preferences: body.preferences, rates: body.rates ?? NO_RATES });
        // Anything the server already converted or formatted is out of date.
        invalidateResource("/api/");
        return { ok: true };
      } catch {
        return { ok: false, error: "Couldn't reach the server. Check your connection." };
      }
    },
    [endpoint]
  );

  const refresh = React.useCallback(async () => {
    try {
      const res = await request.current(endpoint, { credentials: "include" });
      if (!res.ok) return;
      const body = (await res.json()) as Partial<Loaded>;
      if (body.preferences) setLoaded({ preferences: body.preferences, rates: body.rates ?? NO_RATES });
    } catch {
      // Prices stay in INR and times in the device's zone.
    }
  }, [endpoint]);

  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the zone is only knowable in the browser
    setDetected(detectTimeZone());
    void refresh();
  }, [refresh]);

  const preferences = loaded?.preferences ?? null;
  const synced = React.useRef(false);
  React.useEffect(() => {
    if (!preferences || !detected || synced.current) return;
    synced.current = true;
    const action = decideZoneSync(preferences, detected);
    if (action === "save") void patch({ timeZone: detected, timeZoneSource: "detected" });
    if (action === "suggest" && window.localStorage?.getItem(DISMISSED_KEY) !== detected) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- follows the preferences that just loaded
      setSuggestion(detected);
    }
  }, [preferences, detected, patch]);

  const saved = preferences?.timeZone ?? null;
  // In the browser only: module state on the server would be shared by requests.
  if (typeof window !== "undefined") setViewerTimeZone(saved ?? undefined);

  const value: LocaleContextValue = {
    provided: true,
    preferences,
    timeZone: saved ?? viewerTimeZone(),
    detectedTimeZone: detected,
    currency: preferences
      ? resolveDisplayCurrency({
          saved: preferences.currency,
          savedIsChosen: preferences.currencyIsChosen,
          locales: typeof navigator === "undefined" ? null : navigator.languages,
        })
      : "INR",
    rates: loaded?.rates ?? NO_RATES,
    save: patch,
    refresh,
  };

  const dismiss = () => {
    if (suggestion) window.localStorage?.setItem(DISMISSED_KEY, suggestion);
    setSuggestion(null);
  };

  return (
    <LocaleContext.Provider value={value}>
      {children}
      {suggestion && saved && (
        <div
          role="status"
          className="fixed bottom-4 left-4 right-4 z-50 mx-auto max-w-md rounded-xl border border-border bg-surface p-4 text-[13px] text-text shadow-level-2 sm:left-auto"
        >
          <p className="font-semibold">You appear to be in {zoneTitle(suggestion)}</p>
          <p className="mt-1 text-text-muted">
            Your weekly hours are set in {zoneTitle(saved)}. Changing it moves your open slots; classes already booked keep their time.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              className="rounded-lg bg-brand px-3 py-1.5 font-semibold text-brand-on focus-ring dark:text-navy"
              onClick={() => {
                void patch({ timeZone: suggestion, timeZoneSource: "automatic" }).then((r) => {
                  // A conflict needs a decision: leave it to the settings menu.
                  if (r.ok) setSuggestion(null);
                  else window.alert(`${r.error} Open the time zone menu to review and confirm.`);
                });
              }}
            >
              Switch time zone
            </button>
            <button type="button" className="rounded-lg border border-border px-3 py-1.5 font-semibold text-text-muted focus-ring" onClick={dismiss}>
              Keep current
            </button>
          </div>
        </div>
      )}
    </LocaleContext.Provider>
  );
}

/**
 * Wrap page content with this: when the zone changes, the content is rebuilt so
 * every date on it is formatted again.
 */
export function ZoneBoundary({ children }: { children: React.ReactNode }) {
  const { timeZone } = useLocalePreferences();
  return <React.Fragment key={timeZone}>{children}</React.Fragment>;
}
