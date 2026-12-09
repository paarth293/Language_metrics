"use client";

import { TriangleAlert } from "lucide-react";
import { useEffect } from "react";
import { Button } from "@/components/ui/Button";

export default function TeacherError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[TeacherError]", error);
  }, [error]);

  return (
    <div className="flex min-h-[60vh] items-center justify-center">
      <div role="alert" className="w-full max-w-md rounded-xl border border-border bg-surface p-8 text-center shadow-level-1">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-xl border border-[var(--status-danger-edge)] bg-[var(--status-danger-bg)]">
          <TriangleAlert className="h-7 w-7 text-alert" aria-hidden="true" />
        </div>
        <h2 className="mb-2 text-xl font-bold text-text">Something went wrong</h2>
        <p className="mb-6 text-sm text-text-muted">
          {error?.message?.includes("fetch") ? "Network error — check your connection." : "An unexpected error occurred."}
        </p>
        <Button onClick={reset}>Try again</Button>
      </div>
    </div>
  );
}
