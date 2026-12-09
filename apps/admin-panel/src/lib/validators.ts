import { z } from "zod";

/** Teacher approval/rejection — PATCH /api/teachers/[id] */
export const teacherStatusSchema = z.object({
  status: z.enum(["APPROVED", "REJECTED"], {
    message: "Status must be 'APPROVED' or 'REJECTED'.",
  }),
});

/** Teacher moderation actions — POST /api/teachers/[id]/status */
export const teacherActionSchema = z.object({
  action: z.enum(["suspend", "reactivate", "ban"], {
    message: "Action must be 'suspend', 'reactivate', or 'ban'.",
  }),
});

/**
 * Payout status update — PATCH /api/payouts/[id]. One action per request, each
 * carrying only what the admin must supply; amounts and legality are decided by
 * the payout workflow on the server.
 */
export const payoutActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("processing") }),
  z.object({
    action: z.literal("paid"),
    utr: z.string().trim().min(1, "Enter the transaction reference (UTR).").max(60),
    paidAt: z.string().datetime({ offset: true }).optional(),
  }),
  z.object({ action: z.literal("failed"), reason: z.string().trim().min(5, "Give a reason.").max(500) }),
  z.object({ action: z.literal("cancelled"), reason: z.string().trim().min(5, "Give a reason.").max(500) }),
]);

/**
 * Admin invite (create a new admin user) — POST via admin-users/actions.ts.
 * Added alongside the "Invite Admin" flow (docs/audits/error-log.md #F1): the roleKey enum
 * here must stay in sync with permissions.ts's ROLE_PRESETS keys.
 */
export const inviteAdminSchema = z.object({
  name: z.string().trim().min(1, "Name is required.").max(200, "Name is too long."),
  email: z.string().trim().toLowerCase().email("Enter a valid email address."),
  roleKey: z.enum(
    ["SUPER_ADMIN", "FINANCE_ADMIN", "TEACHER_ADMIN", "SUPPORT_ADMIN", "CONTENT_ADMIN"],
    { message: "Select a valid role." }
  ),
});

/** Password change */
export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required."),
  newPassword: z
    .string()
    .min(12, "Password must be at least 12 characters.")
    .regex(/[A-Z]/, "Password must contain at least one uppercase letter.")
    .regex(/[a-z]/, "Password must contain at least one lowercase letter.")
    .regex(/[0-9]/, "Password must contain at least one number.")
    .regex(/[^A-Za-z0-9]/, "Password must contain at least one special character."),
  confirmPassword: z.string(),
}).refine((data) => data.newPassword === data.confirmPassword, {
  message: "Passwords do not match.",
  path: ["confirmPassword"],
});

/**
 * Helper: parse request body against a Zod schema.
 * Returns { success: true, data } or { success: false, error }.
 */
export function parseBody<T>(
  schema: z.ZodType<T>,
  body: unknown
): { success: true; data: T } | { success: false; error: string } {
  const result = schema.safeParse(body);
  if (!result.success) {
    const firstError = result.error.issues[0]?.message ?? "Invalid input.";
    return { success: false, error: firstError };
  }
  return { success: true, data: result.data };
}
