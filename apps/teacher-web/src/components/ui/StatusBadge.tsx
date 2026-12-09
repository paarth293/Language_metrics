import { Clock, CheckCircle2, XCircle, CalendarClock } from "lucide-react";
import type { VerificationStatus } from "@/types";

// Tones come from the shared status palette (`.lm-status` in globals.css), so
// every pairing is AA-checked in one place instead of per badge.
const CONFIG: Record<
  VerificationStatus,
  { label: string; icon: typeof Clock; tone: "pending" | "info" | "success" | "danger" }
> = {
  PENDING: { label: "Pending review", icon: Clock, tone: "pending" },
  INTERVIEW_SCHEDULED: { label: "Interview scheduled", icon: CalendarClock, tone: "info" },
  APPROVED: { label: "Approved", icon: CheckCircle2, tone: "success" },
  REJECTED: { label: "Rejected", icon: XCircle, tone: "danger" },
};

export default function StatusBadge({
  status,
  showIcon = true,
  className = "",
}: {
  status: VerificationStatus;
  showIcon?: boolean;
  className?: string;
}) {
  const cfg = CONFIG[status] ?? CONFIG.PENDING;
  const Icon = cfg.icon;

  return (
    <span className={`lm-status ${className}`} data-tone={cfg.tone}>
      {showIcon ? <Icon className="h-3.5 w-3.5" aria-hidden="true" /> : <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />}
      {cfg.label}
    </span>
  );
}
export type { VerificationStatus };
