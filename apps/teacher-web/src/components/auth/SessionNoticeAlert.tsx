"use client";

import { useSearchParams } from "next/navigation";

// Reasons set by the proxy, silent-refresh and the app shell when they send a
// visitor back to a login page.
const REASON_MESSAGES: Record<string, string> = {
  session_expired: "Your session expired. Please sign in again.",
  suspended: "This account is suspended. Please contact support.",
  security: "For your security you were signed out. Please sign in again.",
};

export function SessionNoticeAlert() {
  const reason = useSearchParams().get("reason");
  const message = reason ? REASON_MESSAGES[reason] : undefined;
  if (!message) return null;

  return (
    <div role="status" className="mb-6 px-4 py-3 rounded-lg bg-gold/10 border border-gold/30 text-text text-sm">
      {message}
    </div>
  );
}
