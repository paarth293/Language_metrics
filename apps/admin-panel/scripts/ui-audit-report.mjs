// Builds the colour-verification / responsive report from crawler output.
//
//   node scripts/ui-audit-report.mjs <beforeDir> <afterDir|-> <out.md>
//
// Reads audit-<viewport>.json files written by ui-audit-crawl.mjs.
import fs from "node:fs";
import path from "node:path";

const [beforeDir, afterDirArg, outFile] = process.argv.slice(2);
if (!beforeDir || !outFile) {
  console.error("usage: ui-audit-report.mjs <beforeDir> <afterDir|-> <out.md>");
  process.exit(2);
}
const afterDir = afterDirArg && afterDirArg !== "-" ? afterDirArg : null;

function load(dir) {
  if (!dir) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => /^audit-\d+x\d+\.json$/.test(f))
    .flatMap((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")));
}
const before = load(beforeDir);
const after = load(afterDir);

const sum = (a, f) => a.reduce((s, x) => s + f(x), 0);
const ok = (r) => r.audit && !r.error;
function totals(rows) {
  const good = rows.filter(ok);
  return {
    pages: good.length,
    errors: rows.length - good.length,
    textChecked: sum(good, (r) => r.audit.textChecked),
    textFail: sum(good, (r) => sum(r.audit.textFailures, (f) => f.count)),
    placeholder: sum(good, (r) => r.audit.placeholderFails.length),
    boundary: sum(good, (r) => r.audit.boundaryFails.length),
    unlabeled: sum(good, (r) => r.audit.unlabeled.length),
    small: sum(good, (r) => r.audit.smallTargets.length),
    overflowPages: good.filter((r) => r.audit.overflowing.length || r.audit.scrollOverflowX > 1 || r.audit.docOverflowX > 1).length,
    clipped: sum(good, (r) => r.audit.clippedText.length),
    padded: sum(good, (r) => r.audit.paddedNumbers.length),
  };
}
const tb = totals(before);
const ta = after.length ? totals(after) : null;

const md = [];
md.push("# Admin portal — colour, contrast and responsive verification\n");
md.push("Measured in a real browser: every visible text node is resolved to its computed foreground colour (with opacity) and its effective background (compositing every translucent ancestor layer), then compared against WCAG 2.2 AA — 4.5:1 for normal text, 3:1 for large text (≥24px, or ≥18.66px bold). Placeholders need 4.5:1. Input / select boundaries need 3:1 against their surroundings (the border **or** the fill may provide it). Touch targets below 24×24px (WCAG 2.5.8) are listed; inline links are exempt.\n");

md.push("## Summary\n");
const row = (label, k) => `| ${label} | ${tb[k]} | ${ta ? ta[k] : "—"} |`;
md.push("| Metric (all routes × all viewports) | Before | After |\n|---|---:|---:|");
md.push(row("Page captures audited", "pages"));
md.push(row("Capture errors", "errors"));
md.push(row("Text nodes checked", "textChecked"));
md.push(row("**Text contrast failures**", "textFail"));
md.push(row("Placeholder contrast failures", "placeholder"));
md.push(row("Control boundary < 3:1", "boundary"));
md.push(row("Unlabelled controls", "unlabeled"));
md.push(row("Targets under 24×24px", "small"));
md.push(row("Captures with horizontal overflow", "overflowPages"));
md.push(row("Clipped text without ellipsis", "clipped"));
md.push(row("Zero-padded / invalid numbers", "padded"));
md.push("");

// Unique failing colour pairs on the "before" side, with where they occur.
function pairTable(rows, title) {
  const map = new Map();
  for (const r of rows.filter(ok)) {
    for (const f of r.audit.textFailures) {
      const key = `${f.fg}|${f.bg}|${f.required}`;
      const e = map.get(key) ?? { fg: f.fg, bg: f.bg, ratio: f.ratio, required: f.required, count: 0, routes: new Set(), sample: f.samples[0] };
      e.count += f.count;
      e.routes.add(r.route);
      map.set(key, e);
    }
  }
  const list = [...map.values()].sort((a, b) => b.count - a.count);
  const out = [`## ${title}\n`];
  if (!list.length) {
    out.push("No text contrast failures.\n");
    return out;
  }
  out.push("| Component (sample) | Routes | Foreground | Background | Ratio | Required | Result | Instances |\n|---|---|---|---|---:|---:|---|---:|");
  for (const e of list.slice(0, 60)) {
    const routes = [...e.routes];
    const where = routes.length > 3 ? `${routes.slice(0, 3).join(", ")} +${routes.length - 3} more` : routes.join(", ");
    const comp = `\`${e.sample.el}\` “${e.sample.text.replace(/\|/g, "/")}”`;
    out.push(`| ${comp} | ${where} | \`${e.fg}\` | \`${e.bg}\` | ${e.ratio} | ${e.required} | FAIL | ${e.count} |`);
  }
  out.push("");
  return out;
}
md.push(...pairTable(before, "Contrast failures — before"));
if (ta) md.push(...pairTable(after, "Contrast failures — after (remaining)"));

// Per-route table at one reference viewport.
const refVp = process.env.REF_VP ?? "1440x900";
md.push(`## Per-route result at ${refVp}\n`);
md.push("| Route | Before: text fails | After: text fails | Placeholder | Boundary | Unlabelled | Verdict |\n|---|---:|---:|---:|---:|---:|---|");
const byRoute = (rows) => new Map(rows.filter((r) => r.viewport === refVp && ok(r)).map((r) => [r.route, r.audit]));
const bm = byRoute(before);
const am = byRoute(after);
for (const [route, b] of bm) {
  const a = am.get(route);
  const bf = sum(b.textFailures, (f) => f.count);
  const af = a ? sum(a.textFailures, (f) => f.count) : null;
  const verdict = a ? (af === 0 && !a.placeholderFails.length && !a.boundaryFails.length ? "PASS" : "FAIL") : "—";
  md.push(`| \`${route}\` | ${bf} | ${af ?? "—"} | ${a ? a.placeholderFails.length : "—"} | ${a ? a.boundaryFails.length : "—"} | ${a ? a.unlabeled.length : "—"} | ${verdict} |`);
}
md.push("");

// Responsive table.
function overflowTable(rows, title) {
  const bad = rows.filter(ok).filter((r) => r.audit.overflowing.length || r.audit.scrollOverflowX > 1 || r.audit.docOverflowX > 1 || r.audit.clippedText.length);
  const out = [`## ${title}\n`];
  if (!bad.length) {
    out.push("No horizontal overflow or clipped text on any route at any viewport.\n");
    return out;
  }
  out.push("| Viewport | Route | Main scroll overflow | Elements outside content | Clipped text |\n|---|---|---:|---|---|");
  for (const r of bad.slice(0, 80)) {
    const o = r.audit.overflowing.slice(0, 2).map((x) => `\`${x.el}\``).join(", ") || "—";
    const c = r.audit.clippedText.slice(0, 2).map((x) => `“${x.text}”`).join(", ") || "—";
    out.push(`| ${r.viewport} | \`${r.route}\` | ${r.audit.scrollOverflowX}px | ${o} | ${c} |`);
  }
  out.push("");
  return out;
}
md.push(...overflowTable(before, "Responsive issues — before"));
if (ta) md.push(...overflowTable(after, "Responsive issues — after"));

const padded = (rows) => rows.filter(ok).flatMap((r) => r.audit.paddedNumbers.map((p) => `${r.route} → \`${p.text}\``));
const pb = [...new Set(padded(before))];
md.push("## Number formatting findings\n");
md.push(pb.length ? `Before: ${pb.join("; ")}\n` : "Before: none detected.\n");
if (ta) {
  const pa = [...new Set(padded(after))];
  md.push(pa.length ? `After: ${pa.join("; ")}\n` : "After: none detected.\n");
}

fs.writeFileSync(outFile, md.join("\n"));
console.log("wrote", outFile);
