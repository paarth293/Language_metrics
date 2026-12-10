import { describe, expect, it } from "vitest";
import { devDatasourceUrl } from "./dev-datasource";

const TRANSACTION =
  "postgresql://app.ref:p%40ss@aws-1-ap-south-1.pooler.supabase.com:6543/postgres?pgbouncer=true&connection_limit=1";

describe("devDatasourceUrl", () => {
  it("moves a development transaction-pooler URL to the session pooler", () => {
    const url = new URL(devDatasourceUrl({ NODE_ENV: "development", DATABASE_URL: TRANSACTION })!);
    expect(url.port).toBe("5432");
    expect(url.searchParams.has("pgbouncer")).toBe(false);
    expect(url.searchParams.get("connection_limit")).toBe("3");
    expect(url.searchParams.get("pool_timeout")).toBe("20");
  });

  it("keeps the credentials, host and database unchanged", () => {
    const before = new URL(TRANSACTION);
    const after = new URL(devDatasourceUrl({ NODE_ENV: "development", DATABASE_URL: TRANSACTION })!);
    expect(after.username).toBe(before.username);
    expect(after.password).toBe(before.password);
    expect(after.hostname).toBe(before.hostname);
    expect(after.pathname).toBe(before.pathname);
  });

  it.each(["production", "test", undefined])("changes nothing when NODE_ENV is %s", (nodeEnv) => {
    expect(devDatasourceUrl({ NODE_ENV: nodeEnv, DATABASE_URL: TRANSACTION })).toBeUndefined();
  });

  it("can be switched off", () => {
    expect(
      devDatasourceUrl({ NODE_ENV: "development", DATABASE_URL: TRANSACTION, DEV_DB_SESSION_POOLER: "false" }),
    ).toBeUndefined();
  });

  it.each([
    ["a local Postgres", "postgresql://postgres:postgres@localhost:6543/postgres"],
    ["a session-pooler URL", "postgresql://u:p@aws-1-ap-south-1.pooler.supabase.com:5432/postgres"],
    ["a look-alike host", "postgresql://u:p@pooler.supabase.com.example.test:6543/postgres"],
    ["an unparseable value", "not a url"],
    ["an empty value", ""],
  ])("leaves %s alone", (_label, databaseUrl) => {
    expect(devDatasourceUrl({ NODE_ENV: "development", DATABASE_URL: databaseUrl })).toBeUndefined();
  });
});
