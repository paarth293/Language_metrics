// Read-only authorization checks. GET only; foreign / random IDs only; no mutations.
import { BASE, launch, login, logout, save } from "./lib.mjs";
const browser = await launch();
const context = await browser.newContext();
const { page: lp } = await login(context);
const anon = await browser.newContext(); // no cookies
const FOREIGN = "00000000-0000-4000-8000-000000000001";
const GETS = [
  // own-data routes (should be 200 with cookie, 401 without)
  "/api/students/dashboard", "/api/students/classes?filter=upcoming", "/api/students/wallet", "/api/students/profile", "/api/students/me",
  "/api/students/notifications", "/api/students/notifications/unread-count", "/api/students/recordings", "/api/students/chat", "/api/students/complaints",
  "/api/invoices", "/api/coins/balance", "/api/live/token",
  // foreign / invalid IDs (IDOR probes) - expect 401/403/404, never 200 with data
  `/api/students/teacher/${FOREIGN}`, `/api/students/chat/${FOREIGN}`, `/api/invoices/${FOREIGN}/download`,
  `/api/live/${FOREIGN}/status`, `/api/live/${FOREIGN}/meter`, `/api/v1/classes/${FOREIGN}/meter`, `/api/v1/invoices/${FOREIGN}/download`,
  // mobile (Bearer-only): cookie must NOT authenticate
  "/api/v1/me", "/api/v1/classes", "/api/v1/teachers", "/api/v1/wallet/balance", "/api/v1/invoices",
  // cron (secret-only)
  "/api/cron/reconcile-payments", "/api/cron/reconcile-sessions",
  // validation
  "/api/students/classes?filter=__bad__", "/api/students/discover?limit=100000&minRate=-1",
  // unrelated apps' routes proxied nowhere in student-web: expect 404
  "/api/teachers/dashboard", "/api/admin/stats",
];
const rows = [];
for (const p of GETS) {
  const a = await context.request.get(`${BASE}${p}`, { maxRedirects: 0 }).catch((e) => ({ status: () => "ERR", text: async () => String(e) }));
  const b = await anon.request.get(`${BASE}${p}`, { maxRedirects: 0 }).catch((e) => ({ status: () => "ERR" }));
  let body = "";
  try { body = (await a.text()).slice(0, 110).replace(/\s+/g, " "); } catch {}
  rows.push({ path: p.replace(FOREIGN, "<foreign-uuid>"), studentCookie: a.status(), noCookie: b.status(), sample: body.replace(/"(email|token|name)":"[^"]*"/g, '"$1":"<redacted>"') });
}
// Page routes without cookie: client-side guard (proxy matches /api only) - record what the server returns.
const pages = ["/dashboard", "/wallet", "/profile", "/live/abc", "/teacher/abc/book"];
const pageRows = [];
for (const p of pages) {
  const r = await anon.request.get(`${BASE}${p}`, { maxRedirects: 0 });
  pageRows.push({ path: p, noCookieStatus: r.status(), bytes: (await r.body()).length });
}
// Origin check on a cookie route with a hostile Origin (POST to logout is the only no-op-safe write: use an invalid route instead)
const csrf = await context.request.post(`${BASE}/api/students/device-tokens`, { headers: { origin: "https://evil.example" }, data: {} });
const csrfStatus = csrf.status();
const closed = await logout(lp);
await anon.close();
await browser.close();
save("authz.json", { rows, pageRows, hostileOriginPostStatus: csrfStatus, loggedOut: closed });
console.table(rows.map((r) => ({ path: r.path, cookie: r.studentCookie, anon: r.noCookie })));
console.log(JSON.stringify({ pageRows, csrfStatus, closed }));
