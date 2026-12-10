/**
 * Build the local staging database: migrate, then seed known accounts and a
 * realistic volume of data (for end-to-end runs and dashboard timings).
 *
 *   docker compose -f tooling/staging/docker-compose.yml up -d --wait
 *   node tooling/staging/setup.mjs            # idempotent: wipes and reseeds
 *
 * Refuses any database that is not on localhost: it TRUNCATEs every table.
 * Accounts it creates (password for all: Staging#2026pass):
 *   admin    staging-admin@example.test     (Super Admin; 2FA is set up on first login)
 *   newadmin staging-newadmin@example.test  (must change password, then set up 2FA)
 *   student  staging-student@example.test   (5,000 coins)
 *   teacher  staging-teacher@example.test   (approved, books any time)
 *   pending  staging-pending-1..3@example.test (awaiting approval)
 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const require = createRequire(join(root, "packages", "database", "package.json"));
const { PrismaClient } = require("@prisma/client");
const bcrypt = require("bcryptjs");

export const STAGING_DB = "postgresql://lm:lm_staging@localhost:55432/lm_staging";
export const PASSWORD = "Staging#2026pass";
export const ACCOUNTS = {
  admin: "staging-admin@example.test",
  student: "staging-student@example.test",
  teacher: "staging-teacher@example.test",
};

const url = process.env.STAGING_DATABASE_URL || STAGING_DB;
const host = new URL(url).hostname;
if (!["localhost", "127.0.0.1", "::1"].includes(host)) {
  console.error(`Refusing to wipe ${host}: the staging setup only runs against localhost.`);
  process.exit(1);
}

const env = { ...process.env, DATABASE_URL: url, DIRECT_URL: url };
const schema = join(root, "packages", "database", "prisma", "schema.prisma");
execFileSync(process.execPath, [require.resolve("prisma/build/index.js"), "migrate", "deploy", `--schema=${schema}`], { env, stdio: "inherit" });

const db = new PrismaClient({ datasourceUrl: url });
const DAY = 24 * 60 * 60 * 1000;
const now = Date.now();
const pick = (arr, i) => arr[i % arr.length];

async function wipe() {
  const tables = await db.$queryRaw`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  await db.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(", ")} CASCADE`);
}

async function main() {
  await wipe();
  const hash = await bcrypt.hash(PASSWORD, 10);

  await db.platformSetting.createMany({
    data: [
      { key: "COMMISSION_PCT", value: "30" },
      { key: "TEACHER_REGISTRATION_FEE", value: "39900" },
      { key: "DEMO_CLASS_FEE", value: "2900" },
      { key: "RECORDING_EXPIRY_DAYS", value: "15" },
      { key: "OUTREACH_MESSAGE_COIN_COST", value: "50" },
      { key: "COIN_TO_INR_RATE", value: "1" },
    ],
  });

  // ── Known accounts ────────────────────────────────────────────────────
  const adminId = randomUUID();
  await db.user.create({ data: { id: adminId, email: ACCOUNTS.admin, role: "ADMIN", emailVerified: true, passwordHash: hash } });
  await db.adminUser.create({
    data: { userId: adminId, name: "Staging Admin", email: ACCOUNTS.admin, passwordHash: hash, roleKey: "SUPER_ADMIN", isSuperAdmin: true, permissions: [] },
  });

  // A newly invited admin: must change the temporary password, then set up 2FA.
  const newAdminId = randomUUID();
  await db.user.create({ data: { id: newAdminId, email: "staging-newadmin@example.test", role: "ADMIN", emailVerified: true, passwordHash: hash } });
  await db.adminUser.create({
    data: { userId: newAdminId, name: "New Admin", email: "staging-newadmin@example.test", passwordHash: hash, roleKey: "SUPPORT_ADMIN", isSuperAdmin: false, permissions: [], mustChangePassword: true },
  });

  const studentId = randomUUID();
  await db.user.create({
    data: {
      id: studentId, email: ACCOUNTS.student, role: "STUDENT", emailVerified: true, passwordHash: hash,
      studentProfile: { create: { name: "Staging Student", languageToLearn: "Spanish", onboardingComplete: true } },
      coinAccount: { create: { balance: 5000, lifetimeEarned: 5000 } },
    },
  });
  await db.coinTransaction.create({ data: { userId: studentId, type: "BONUS", amount: 5000, balanceAfter: 5000, description: "Staging grant" } });

  const teacherId = randomUUID();
  await db.user.create({
    data: {
      id: teacherId, email: ACCOUNTS.teacher, role: "TEACHER", emailVerified: true, passwordHash: hash,
      teacherProfile: {
        create: {
          name: "Staging Teacher", experienceLevel: "EXPERIENCED", status: "APPROVED", onboardingComplete: true,
          language: "Spanish", languages: ["Spanish", "English"], bio: "Spanish teacher for staging runs.", timeZone: "Asia/Kolkata",
          rates: { create: [{ type: "HOURLY", amount: 50000 }] },
          availability: { create: Array.from({ length: 7 }, (_, d) => ({ dayOfWeek: d, startTime: "00:00", endTime: "23:59" })) },
        },
      },
    },
  });

  for (let i = 1; i <= 3; i++) {
    await db.user.create({
      data: {
        id: randomUUID(), email: `staging-pending-${i}@example.test`, role: "TEACHER", emailVerified: true, passwordHash: hash,
        teacherProfile: { create: { name: `Pending Teacher ${i}`, experienceLevel: "FRESHER", status: "PENDING", language: "French", languages: ["French"] } },
      },
    });
  }

  // ── Volume: what a few months of a live platform looks like ──────────
  const LANGS = ["Spanish", "French", "German", "Japanese", "Hindi", "Korean"];
  const teacherIds = Array.from({ length: 80 }, () => randomUUID());
  await db.user.createMany({ data: teacherIds.map((id, i) => ({ id, email: `t${i}@load.example.test`, role: "TEACHER", emailVerified: true, createdAt: new Date(now - (i % 120) * DAY) })) });
  await db.teacherProfile.createMany({
    data: teacherIds.map((userId, i) => ({ userId, name: `Load Teacher ${i}`, experienceLevel: "EXPERIENCED", status: i % 10 === 0 ? "PENDING" : "APPROVED", language: pick(LANGS, i), languages: [pick(LANGS, i)], onboardingComplete: true })),
  });
  await db.teacherRate.createMany({ data: teacherIds.map((teacherId, i) => ({ teacherId, type: "HOURLY", amount: 30000 + (i % 7) * 5000 })) });

  const studentIds = Array.from({ length: 2000 }, () => randomUUID());
  await db.user.createMany({ data: studentIds.map((id, i) => ({ id, email: `s${i}@load.example.test`, role: "STUDENT", emailVerified: true, createdAt: new Date(now - (i % 180) * DAY) })) });
  await db.studentProfile.createMany({ data: studentIds.map((userId, i) => ({ userId, name: `Load Student ${i}`, languageToLearn: pick(LANGS, i), onboardingComplete: true })) });

  const bookings = [];
  const sessions = [];
  const payments = [];
  const reviews = [];
  for (let i = 0; i < 20000; i++) {
    const id = randomUUID();
    const status = pick(["COMPLETED", "COMPLETED", "COMPLETED", "CONFIRMED", "CANCELLED"], i);
    const createdAt = new Date(now - (i % 150) * DAY - (i % 24) * 3600_000);
    const studentId_ = pick(studentIds, i * 7);
    const teacherId_ = pick(teacherIds, i * 13);
    bookings.push({ id, studentId: studentId_, teacherId: teacherId_, type: "HOURLY", status, amountPaid: 50000, commissionPct: 30, commissionAmount: 15000, teacherEarnings: 35000, createdAt });
    const start = status === "CONFIRMED" ? new Date(now + (i % 20) * 3600_000) : createdAt;
    sessions.push({ id: randomUUID(), bookingId: id, scheduledStart: start, scheduledEnd: new Date(start.getTime() + 3600_000), status: status === "CONFIRMED" ? "SCHEDULED" : status === "CANCELLED" ? "CANCELLED" : "COMPLETED", createdAt });
    payments.push({ id: randomUUID(), userId: studentId_, bookingId: id, type: "BOOKING", amount: 50000, status: status === "CANCELLED" ? "REFUNDED" : "SUCCESS", createdAt });
    if (status === "COMPLETED" && i % 3 === 0) reviews.push({ bookingId: id, studentId: studentId_, teacherId: teacherId_, rating: 3 + (i % 3), createdAt });
  }
  for (let i = 0; i < bookings.length; i += 5000) {
    await db.booking.createMany({ data: bookings.slice(i, i + 5000) });
    await db.classSession.createMany({ data: sessions.slice(i, i + 5000) });
    await db.payment.createMany({ data: payments.slice(i, i + 5000) });
  }
  await db.review.createMany({ data: reviews });
  await db.payout.createMany({
    data: teacherIds.map((teacherId, i) => ({ teacherId, amount: 100000 + i * 1000, status: pick(["PENDING", "PROCESSING", "PAID"], i), periodStart: new Date(now - 30 * DAY), periodEnd: new Date(now) })),
  });
  await db.complaint.createMany({
    data: Array.from({ length: 40 }, (_, i) => ({ ticketNumber: `STG-${1000 + i}`, studentId: pick(studentIds, i), subject: `Staging complaint ${i}`, description: "Seeded for staging.", status: pick(["NEW", "INVESTIGATING", "RESOLVED"], i) })),
  });

  // Planner statistics, as on a database that has been running a while.
  await db.$executeRawUnsafe("ANALYZE");
  console.log(`Staging ready: ${studentIds.length + 1} students, ${teacherIds.length + 4} teachers, ${bookings.length} bookings, ${payments.length} payments.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
