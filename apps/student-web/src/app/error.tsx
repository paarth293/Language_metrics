"use client";

import { TriangleAlert } from "lucide-react";
import { useEffect } from "react";
import { Panel } from "@repo/student-portal";
import { Button } from "@/components/ui/Button";

export default function StudentError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[StudentError]", error);
    if (process.env.NEXT_PUBLIC_SENTRY_DSN) {
      void import("@sentry/nextjs")
        .then((Sentry) => Sentry.captureException(error))
        .catch(() => {});
    }
  }, [error]);

  return (
    <div className="flex items-center justify-center min-h-[60vh]">
      <Panel className="w-full max-w-md p-8 text-center">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-xl bg-alert/10">
          <TriangleAlert className="h-7 w-7 text-alert" />
        </div>
        <h2 className="mb-2 text-[18px] font-bold tracking-[-0.015em] text-text">Something went wrong</h2>
        <p className="mb-6 text-[13px] text-text-muted">
          {error?.message?.includes("fetch") ? "Network error — check your connection." : "An unexpected error occurred."}
        </p>
        {error.digest && (
          <p className="mb-4 font-mono text-xs text-text-muted">Reference: {error.digest}</p>
        )}
        <Button onClick={reset}>Try again</Button>
      </Panel>
    </div>
  );
}
