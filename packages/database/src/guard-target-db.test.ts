import { describe, it, expect } from "vitest";
import { checkTarget, hostOf } from "../scripts/guard-target-db.mjs";

const REMOTE = "postgresql://user:secret@db.example.supabase.co:5432/postgres";
const POOLER = "postgresql://user:secret@aws-0-pooler.example.com:6543/postgres?pgbouncer=true";

describe("guard-target-db checkTarget", () => {
  it("allows local databases without confirmation", () => {
    expect(checkTarget({ databaseUrl: "postgresql://u:p@localhost:5432/dev" }).ok).toBe(true);
    expect(checkTarget({ databaseUrl: "postgresql://u:p@127.0.0.1:5432/dev" }).ok).toBe(true);
  });

  it("refuses a remote host and reports only the host, never the credentials", () => {
    const v = checkTarget({ databaseUrl: REMOTE });
    expect(v.ok).toBe(false);
    if (!v.ok) {
      expect(v.host).toBe("db.example.supabase.co");
      expect(JSON.stringify(v)).not.toContain("secret");
    }
  });

  it("accepts a remote host only when CONFIRM_DB_HOST names it exactly", () => {
    expect(checkTarget({ databaseUrl: REMOTE, confirmHost: "db.example.supabase.co" }).ok).toBe(true);
    expect(checkTarget({ databaseUrl: REMOTE, confirmHost: "DB.EXAMPLE.SUPABASE.CO " }).ok).toBe(true);
    expect(checkTarget({ databaseUrl: REMOTE, confirmHost: "other.example.com" }).ok).toBe(false);
    expect(checkTarget({ databaseUrl: REMOTE, confirmHost: "true" }).ok).toBe(false);
    expect(checkTarget({ databaseUrl: REMOTE, confirmHost: "" }).ok).toBe(false);
  });

  it("checks DIRECT_URL too: a confirmed pooler does not cover a different direct host", () => {
    expect(checkTarget({ databaseUrl: POOLER, directUrl: REMOTE, confirmHost: "aws-0-pooler.example.com" }).ok).toBe(false);
    expect(checkTarget({ databaseUrl: "postgresql://u:p@localhost/x", directUrl: REMOTE }).ok).toBe(false);
  });

  it("refuses when no database URL is available", () => {
    expect(checkTarget({}).ok).toBe(false);
    expect(checkTarget({ databaseUrl: "not a url" }).ok).toBe(false);
  });

  it("hostOf never throws", () => {
    expect(hostOf(undefined)).toBeNull();
    expect(hostOf("::::")).toBeNull();
    expect(hostOf(REMOTE)).toBe("db.example.supabase.co");
  });
});
