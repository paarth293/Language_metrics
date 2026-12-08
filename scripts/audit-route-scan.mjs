// Read-only static scanner: enumerates API route handlers and classifies guards.
// Usage: node scripts/audit-route-scan.mjs > AUDIT_REPORTS/data/backend/route-scan.json
import fs from "node:fs";
import path from "node:path";

const apps = ["student-web", "teacher-web", "admin-panel"];
const root = process.cwd();
const out = [];

function walk(dir, acc = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === ".next") continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, acc);
    else if (e.name === "route.ts") acc.push(p);
  }
  return acc;
}

const allTests = [];
for (const base of ["apps", "packages", "tests"]) {
  (function w(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (["node_modules", ".next", "dist"].includes(e.name)) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) w(p);
      else if (/\.(test|spec)\.(ts|tsx|mjs|py)$/.test(e.name) || /tests[\/].*\.py$/.test(p)) allTests.push(p);
    }
  })(path.join(root, base));
}
const testText = new Map();
function tt(p) {
  if (!testText.has(p)) testText.set(p, fs.readFileSync(p, "utf8"));
  return testText.get(p);
}

for (const app of apps) {
  const appDir = path.join(root, "apps", app, "src", "app");
  for (const f of walk(appDir)) {
    const rel = path.relative(root, f).replaceAll("\\", "/");
    const urlPath = "/" + path.relative(appDir, path.dirname(f)).replaceAll("\\", "/");
    const src = fs.readFileSync(f, "utf8");
    const methods = [...src.matchAll(/export\s+(?:async\s+function|const)\s+(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD)\b/g)].map((m) => m[1]);
    // Resolve imports of local helpers to widen the scan (one hop).
    const imports = [...src.matchAll(/from\s+["']@\/([^"']+)["']/g)].map((m) => m[1]);
    const guards = new Set();
    const grab = (re, label) => { if (re.test(src)) guards.add(label); };
    grab(/requireAuth\(/, "requireAuth");
    grab(/requireAdmin|requireApiAdmin|requireAdminApi|requireAdminSession|assertAdmin/i, "requireAdmin*");
    grab(/getSession\(|getServerViewer|getViewer\(|getAuthUser|getCurrentUser/i, "session/viewer");
    grab(/verifyAccessToken\(/, "verifyAccessToken");
    grab(/CRON_SECRET/, "CRON_SECRET");
    grab(/verifyCashfreeWebhook|x-webhook-signature|webhook.?signature|verifyWebhook|WebhookReceiver/i, "webhook-signature");
    grab(/requirePermission|hasPermission|can\(/i, "permission-check");
    grab(/verifyCsrf|csrf/i, "csrf");
    grab(/rateLimit|checkRateLimit|rate-limit/i, "rate-limit");
    grab(/role\s*[!=]==?\s*["'](TEACHER|STUDENT|ADMIN)["']/, "inline-role-check");
    const roles = [...new Set([...src.matchAll(/["'](TEACHER|STUDENT|ADMIN|SUPER_ADMIN)["']/g)].map((m) => m[1]))];
    const validation = [];
    if (/\bz\.|from ["']zod["']/.test(src)) validation.push("zod");
    if (/safeParse|\.parse\(/.test(src)) validation.push("parse");
    if (/validation["']|validators["']|sanitize/.test(src)) validation.push("local-validators");
    const models = [...new Set([...src.matchAll(/\b(?:db|prisma|tx)\.([a-z][A-Za-z]+)\.(?:find|create|update|delete|upsert|count|aggregate|group)\w*/g)].map((m) => m[1]))];
    const rawSql = /\$queryRaw|\$executeRaw/.test(src);
    const txn = /\$transaction/.test(src);
    const ownerHints = /(userId|studentId|teacherId|ownerId)\s*[:,]/.test(src);
    const idParam = /\[[A-Za-z]+\]/.test(urlPath);
    // tests referencing the url path or file
    const seg = urlPath.replace(/\[[^\]]+\]/g, "").replace(/\/+$/, "");
    const tests = allTests.filter((t) => {
      const body = tt(t);
      return body.includes(rel.replace(/^apps\/[^/]+\/src\//, "")) || body.includes(`"/api${seg.replace(/^\/api/, "")}`) || body.includes(`${urlPath}/route`) || body.includes(`'${urlPath}`) || body.includes(`"${urlPath}`);
    }).map((t) => path.relative(root, t).replaceAll("\\", "/"));
    out.push({ app, path: urlPath, file: rel, methods, guards: [...guards], roles, validation, models, rawSql, txn, ownerHints, idParam, tests, imports });
  }
}
console.log(JSON.stringify(out, null, 1));
