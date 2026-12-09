/**
 * Erasing a student account, ERASURE_GRACE_DAYS after the student asked.
 *
 * Personal data is wiped or deleted. Records the business must keep are kept,
 * linked to the now-anonymous account:
 *
 *   erased   User: email, password, username, 2FA, every token; StudentProfile:
 *            name, photo, date of birth, billing state; OAuth links, email
 *            codes, device tokens, notifications, messages the student sent.
 *   kept     bookings, class sessions and attendance, payments, payment
 *            orders, the coin ledger and invoices (tax and accounting records
 *            with a legal retention period; invoices keep the payer details
 *            printed on them), and reviews, now shown as "Deleted user".
 *
 * The whole erasure is one transaction, conditional on the account still
 * being due, so a run that dies halfway leaves nothing half-erased and two
 * runs cannot erase the same account twice. Files in storage (profile photo,
 * attachments of deleted messages) are not removed here; see
 * docs/runbook.md, "Account deletion".
 */
import { db } from "@repo/database";
import { log } from "@repo/logger";
import { SWEEP_BUDGET_MS, sweepInBatches } from "./cron-lock";

export const ERASURE_GRACE_DAYS = 30;
export const DELETED_NAME = "Deleted user";

const DAY_MS = 24 * 60 * 60 * 1000;

/** The address an erased account is given: unique, unroutable (.invalid is reserved), and not personal. */
export function erasedEmail(userId: string): string {
  return `deleted-${userId}@deleted.invalid`;
}

export function erasureDueBefore(now: Date): Date {
  return new Date(now.getTime() - ERASURE_GRACE_DAYS * DAY_MS);
}

/**
 * Erase one account if it is still due. Returns false when it no longer is
 * (already erased, or the request was withdrawn).
 */
export async function eraseStudentAccount(userId: string, now: Date = new Date()): Promise<boolean> {
  return db.$transaction(async (tx) => {
    const claimed = await tx.user.updateMany({
      where: {
        id: userId,
        deletedAt: null,
        studentProfile: { deletionRequestedAt: { lte: erasureDueBefore(now) } },
      },
      data: {
        email: erasedEmail(userId),
        deletedAt: now,
        passwordHash: null,
        username: null,
        emailVerified: false,
        emailVerificationToken: null,
        emailVerificationTokenPrefix: null,
        emailVerificationExpiry: null,
        passwordResetToken: null,
        passwordResetExpiry: null,
        totpEnabled: false,
        totpSecret: null,
        backupCodes: [],
      },
    });
    if (claimed.count === 0) return false;

    await tx.studentProfile.update({
      where: { userId },
      data: { name: DELETED_NAME, avatarUrl: null, dateOfBirth: null, billingState: null, status: "BLOCKED" },
    });
    await tx.oAuthAccount.deleteMany({ where: { userId } });
    await tx.emailVerificationCode.deleteMany({ where: { userId } });
    await tx.deviceToken.deleteMany({ where: { userId } });
    await tx.notification.deleteMany({ where: { userId } });
    await tx.chatMessage.deleteMany({ where: { senderId: userId } });
    return true;
  });
}

export interface ErasureRun {
  erased: number;
  failed: number;
  budgetExhausted: boolean;
}

/** Erase every account whose grace period is over. Runs under the cron lock. */
export async function eraseDueAccounts(now: Date = new Date(), budgetMs = SWEEP_BUDGET_MS): Promise<ErasureRun> {
  const run: ErasureRun = { erased: 0, failed: 0, budgetExhausted: false };
  const dueBefore = erasureDueBefore(now);

  const { budgetExhausted } = await sweepInBatches({
    batchSize: 25,
    budgetMs,
    fetchBatch: async (excludeIds, take) =>
      (
        await db.studentProfile.findMany({
          where: {
            deletionRequestedAt: { lte: dueBefore },
            user: { deletedAt: null },
            ...(excludeIds.length ? { userId: { notIn: excludeIds } } : {}),
          },
          select: { userId: true },
          orderBy: { deletionRequestedAt: "asc" },
          take,
        })
      ).map((row) => ({ id: row.userId })),
    handle: async ({ id }) => {
      try {
        if (await eraseStudentAccount(id, now)) run.erased += 1;
      } catch (error) {
        // One bad account must not stop the others; it is retried next night.
        run.failed += 1;
        log.error("account erasure failed", { userId: id, error });
      }
    },
  });

  run.budgetExhausted = budgetExhausted;
  return run;
}
