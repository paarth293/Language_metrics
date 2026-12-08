import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { exchangeGoogleCode, getGoogleAuthUrl, resolveAppOrigin } from "./oauth";

const env = { ...process.env };
beforeEach(() => {
  process.env.GOOGLE_CLIENT_ID = "client-id";
  process.env.GOOGLE_CLIENT_SECRET = "client-secret";
  process.env.JWT_PRIVATE_KEY = "k";
  process.env.JWT_PUBLIC_KEY = "k";
  process.env.NEXT_PUBLIC_APP_URL = "https://configured.example.com";
});
afterEach(() => {
  process.env = { ...env };
});

describe("resolveAppOrigin", () => {
  it("uses the origin of the request, not the configured URL, so one deployment on two hosts stays on one", () => {
    expect(resolveAppOrigin("https://www.example.org", "https://configured.example.com")).toBe("https://www.example.org");
    expect(resolveAppOrigin("https://other.vercel.app", "https://www.example.org")).toBe("https://other.vercel.app");
  });

  it("keeps the port for local development", () => {
    expect(resolveAppOrigin("http://localhost:3000", "https://configured.example.com")).toBe("http://localhost:3000");
  });

  it("returns an origin only, dropping any path, query or credentials from the input", () => {
    expect(resolveAppOrigin("https://www.example.org/some/path?x=1", undefined)).toBe("https://www.example.org");
    expect(resolveAppOrigin("https://user:pw@www.example.org/", undefined)).toBe("https://www.example.org");
  });

  it("falls back to the configured URL when the request has no usable origin", () => {
    expect(resolveAppOrigin(undefined, "https://configured.example.com/")).toBe("https://configured.example.com");
    expect(resolveAppOrigin("null", "https://configured.example.com")).toBe("https://configured.example.com");
    expect(resolveAppOrigin("javascript:alert(1)", "https://configured.example.com")).toBe("https://configured.example.com");
  });

  it("falls back to localhost when nothing usable is given", () => {
    expect(resolveAppOrigin(undefined, "")).toBe("http://localhost:3000");
    expect(resolveAppOrigin("nonsense", "also nonsense")).toBe("http://localhost:3000");
  });
});

describe("Google redirect URI", () => {
  it("is built on the host the user is on", () => {
    const url = new URL(getGoogleAuthUrl("nonce:teacher", "https://www.example.org"));
    expect(url.searchParams.get("redirect_uri")).toBe("https://www.example.org/api/auth/oauth/callback/google");
    expect(url.searchParams.get("state")).toBe("nonce:teacher");
    expect(url.searchParams.get("client_id")).toBe("client-id");
  });

  it("is the same one used when the code is exchanged, because Google requires the two to match", async () => {
    const seen: string[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("token")) {
        seen.push(new URLSearchParams(String(init?.body)).get("redirect_uri") ?? "");
        return new Response(JSON.stringify({ access_token: "at" }), { status: 200 });
      }
      return new Response(JSON.stringify({ sub: "s", email: "a@b.c", name: "A", picture: "", email_verified: true }), { status: 200 });
    }) as typeof fetch;
    try {
      await exchangeGoogleCode("code", "https://www.example.org");
    } finally {
      globalThis.fetch = realFetch;
    }
    expect(seen).toEqual(["https://www.example.org/api/auth/oauth/callback/google"]);
  });
});
