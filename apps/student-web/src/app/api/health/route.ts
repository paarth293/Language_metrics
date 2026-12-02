import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { pingSessionStore } from "@/lib/redis-session";

export const dynamic = "force-dynamic";
const PROBE_TIMEOUT_MS = 2_000;

export async function GET() {
  const startTime = Date.now();
  let dbStatus = "healthy";

  // 1. Probe Database Connectivity (bounded)
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      db.$queryRaw`SELECT 1`,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("database probe timed out")), PROBE_TIMEOUT_MS);
      }),
    ]);
  } catch (err) {
    console.warn("[HealthCheck] Database probe degraded:", err);
    dbStatus = "degraded";
  } finally {
    clearTimeout(timer);
  }

  // 2. Probe Redis Session Store (bounded)
  const redisStatus = await pingSessionStore(PROBE_TIMEOUT_MS);
  const redisHealthy =
    redisStatus === "healthy" ||
    (process.env.NODE_ENV !== "production" && redisStatus === "unconfigured");

  const overallStatus = dbStatus === "healthy" && redisHealthy ? "healthy" : "degraded";

  return NextResponse.json(
    {
      status: overallStatus,
      timestamp: new Date().toISOString(),
      responseTimeMs: Date.now() - startTime,
      services: {
        database: dbStatus,
        redis: redisStatus,
      },
    },
    { status: overallStatus === "healthy" ? 200 : 503, headers: { "Cache-Control": "no-store" } }
  );
}
