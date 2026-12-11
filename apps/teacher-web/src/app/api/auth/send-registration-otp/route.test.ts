import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// Every Redis command fails, as while Upstash is unreachable.
vi.mock("@/lib/redis-client", () => {
  const fail = async () => {
    throw new Error("Connection is closed.");
  };
  return {
    getRedisClient: () => ({ eval: fail, multi: fail, zrem: fail, set: fail, del: fail, get: fail }),
  };
});
vi.mock("@/lib/db", () => ({
  db: {
    user: { findUnique: async () => null },
    adminUser: { findUnique: async () => null },
  },
}));
const sendVerificationOTP = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@/lib/email", () => ({ sendVerificationOTP }));

function request(email: string) {
  return new NextRequest("http://localhost/api/auth/send-registration-otp", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email }),
  });
}

describe("POST /api/auth/send-registration-otp when Redis commands fail", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  it("answers 503 and sends nothing rather than skipping the limit", async () => {
    const { POST } = await import("./route");

    const res = await POST(request(`outage-${Date.now()}@example.test`));

    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("SERVICE_UNAVAILABLE");
    expect(sendVerificationOTP).not.toHaveBeenCalled();
  });
});
