import { PrismaClient } from "@prisma/client";
import { onPrismaError } from "./db-alerts";
import { devDatasourceUrl } from "./dev-datasource";

function getPooledDatasourceUrl(): string | undefined {
  if (process.env.NODE_ENV !== "production") return undefined;
  const raw = process.env.DATABASE_URL;
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    let changed = false;
    if (!url.searchParams.has("connection_limit")) {
      url.searchParams.set("connection_limit", "1");
      changed = true;
    }
    if (!url.searchParams.has("pool_timeout")) {
      url.searchParams.set("pool_timeout", "20");
      changed = true;
    }
    return changed ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

const prismaClientSingleton = () => {
  const datasourceUrl = getPooledDatasourceUrl() ?? devDatasourceUrl();
  const client = new PrismaClient({
    ...(datasourceUrl ? { datasourceUrl } : {}),
    log: [
      // Errors go through @repo/logger (JSON, secrets masked) and raise an
      // ops alert when the database is down (#8e).
      { emit: "event", level: "error" },
      { emit: "stdout", level: "warn" },
      // Printing every query buried everything else in the dev terminal (about
      // nine lines in ten) and costs time on a Windows console, so it is opt-in.
      ...(process.env.NODE_ENV !== "production" && process.env.PRISMA_LOG_QUERIES === "true"
        ? [{ emit: "stdout" as const, level: "query" as const }]
        : []),
    ],
  });
  client.$on("error", onPrismaError);
  return client;
};

declare global {
  var prismaGlobal: undefined | ReturnType<typeof prismaClientSingleton>;
}

// In production (serverless), always create a new client to avoid stale connections.
// In development, reuse the global to avoid exhausting connections on HMR.
export const db =
  process.env.NODE_ENV === "production"
    ? prismaClientSingleton()
    : (globalThis.prismaGlobal ?? prismaClientSingleton());

if (process.env.NODE_ENV !== "production") globalThis.prismaGlobal = db;

/**
 * A separate client holding exactly one connection, on DIRECT_URL (not
 * pooled) when it is set, else DATABASE_URL. For session-scoped state such as
 * advisory locks: behind a transaction-mode pooler, a lock and its unlock can
 * land on different server connections. The caller must `$disconnect()` it.
 */
export function openDirectConnection(): PrismaClient {
  const url = process.env.DIRECT_URL || process.env.DATABASE_URL || "";
  if (!url) {
    throw new Error("DIRECT_URL or DATABASE_URL must be set.");
  }
  const datasourceUrl = `${url}${url.includes("?") ? "&" : "?"}connection_limit=1`;
  return new PrismaClient({ datasourceUrl, log: ["error"] });
}

const TRANSIENT_PRISMA_CODES = new Set(["P1001", "P1002", "P1008", "P1017", "P2024"]);

export function isTransientDbError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = "code" in error && typeof error.code === "string" ? error.code : "";
  if (TRANSIENT_PRISMA_CODES.has(code)) return true;
  const msg = "message" in error && typeof error.message === "string" ? error.message : "";
  return (
    msg.includes("Connection terminated unexpectedly") ||
    msg.includes("Server has closed the connection") ||
    msg.includes("Can't reach database server") ||
    msg.includes("Timed out fetching a new connection") ||
    msg.includes("ECONNRESET") ||
    msg.includes("ECONNREFUSED") ||
    msg.includes("ETIMEDOUT")
  );
}

/**
 * Retry an idempotent database operation once on transient connection/pooler errors.
 * Never use for non-idempotent financial writes unless they are idempotent by design.
 */
export async function withDbRetry<T>(
  fn: () => Promise<T>,
  options: { retries?: number; delayMs?: number } = {}
): Promise<T> {
  const retries = options.retries ?? 1;
  const delayMs = options.delayMs ?? 120;
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (attempt >= retries || !isTransientDbError(error)) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

export type * from "@prisma/client";
export {
  Prisma,
  PrismaClient,
  UserRole,
  StudentStatus,
  TeacherExperienceLevel,
  VerificationStatus,
  DocumentType,
  DocumentStatus,
  InterviewStatus,
  CoinTransactionType,
  RateType,
  BookingType,
  BookingStatus,
  SessionStatus,
  NoShowParty,
  RecordingStatus,
  RecordingMode,
  LiveParticipantRole,
  SessionBillingStatus,
  PaymentType,
  PaymentStatus,
  PayoutStatus,
  NotificationType,
  AdminUserStatus,
  LanguageStatus,
  CourseStatus,
  CouponDiscountType,
  CouponScope,
  BillingType,
  InvoiceStatus,
  InvoiceEmailStatus,
  ComplaintCategory,
  ComplaintStatus,
  NotificationChannel
} from "@prisma/client";

// Coin ledger — atomic balance operations. Prefer these over hand-written
// CoinTransaction writes; see coin-ledger.ts for why.
export * from "./coin-ledger";
