import React from "react";
import { cn } from "@/lib/cn";

/** Placeholder block. Sized by the caller to match the content it stands in for, so nothing shifts when data lands. */
export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-lg bg-surface-inset", className)} aria-hidden="true" />;
}

/** A bordered card-shaped placeholder (same chrome as a real panel). */
export function SkeletonCard({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-xl border border-border bg-surface", className)} aria-hidden="true" />;
}
