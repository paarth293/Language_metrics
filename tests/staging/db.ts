/**
 * Direct read access to the staging database, so a workflow is checked by
 * what it actually wrote (coins, statuses), not only by what the page says.
 * Refuses anything but localhost.
 */
import { PrismaClient } from "@prisma/client";

const url = process.env.STAGING_DATABASE_URL ?? "postgresql://lm:lm_staging@localhost:55432/lm_staging";
if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname)) {
  throw new Error("The staging suite only reads a local database.");
}

export const db = new PrismaClient({ datasourceUrl: url });

export async function userId(email: string): Promise<string> {
  const user = await db.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
  return user.id;
}

export async function coins(email: string): Promise<{ balance: number; held: number }> {
  const account = await db.coinAccount.findUniqueOrThrow({ where: { userId: await userId(email) } });
  return { balance: account.balance, held: account.heldBalance };
}

/** A start time `days` ahead at 10:00 local, as a datetime-local value. */
export function slotInDays(days: number, hour = 10): string {
  const d = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  d.setHours(hour, 0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
