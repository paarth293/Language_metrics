// Read-only UI audit crawler for the admin panel.
//
//   node scripts/ui-audit-crawl.mjs <stateFile> <outDir> [--routes a,b] [--vps 1440x900,...] [--shots 1440x900,...]
//
// Visits every dashboard route at every required viewport, saves screenshots
// and runs an in-page audit (contrast, placeholder + control-boundary contrast,
// overflow, touch targets, unlabeled controls, zero-padded numbers).
// It only navigates: it never submits forms or clicks action buttons.
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
const require = createRequire(import.meta.url);
const { chromium } = require("@playwright/test");

const base = process.env.ADMIN_URL ?? "http://localhost:3001";
const [stateFile, outDir] = process.argv.slice(2, 4);
if (!stateFile || !outDir) {
  console.error("usage: ui-audit-crawl.mjs <stateFile> <outDir> [--routes a,b] [--vps WxH,..] [--shots WxH,..]");
  process.exit(2);
}
const flag = (n) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > -1 ? process.argv[i + 1] : undefined;
};

const ALL_VPS = [
  "1920x1080", "1440x900", "1366x768", // desktop
  "1024x768", "768x1024", // tablet
  "430x932", "390x844", "375x812", "360x800", // mobile
];
const vps = (flag("vps") ?? ALL_VPS.join(",")).split(",");
// Viewports that also get a full-length capture + nav-open capture.
const fullShots = new Set((flag("shots") ?? "1440x900,768x1024,390x844").split(","));

const STATIC_ROUTES = [
  "/", "/analytics", "/students", "/teachers", "/admin-users", "/languages", "/courses", "/classes",
  "/payments", "/invoices", "/payouts", "/complaints", "/reviews", "/recordings", "/coupons",
  "/notifications", "/live", "/security", "/settings", "/settings/change-password", "/legal", "/audit-logs",
  "/__does-not-exist__",
];
const DETAIL_PARENTS = ["students", "teachers", "classes", "complaints", "payments"];

const slug = (r) => (r === "/" ? "dashboard" : r.replace(/^\//, "").replace(/\//g, "_").replace(/[^\w-]/g, "-"));

// ---------------------------------------------------------------------------
// In-page audit — serialised into the browser, so it must be self-contained.
// ---------------------------------------------------------------------------
function pageAudit() {
  const cv = document.createElement("canvas");
  cv.width = cv.height = 1;
  const cx = cv.getContext("2d", { willReadFrequently: true });
  const cache = new Map();
  const rgba = (c) => {
    if (cache.has(c)) return cache.get(c);
    let v;
    const m = /^rgba?\(([^)]+)\)$/.exec(c);
    if (m) {
      const p = m[1].split(/[\s,\/]+/).filter(Boolean).map(Number);
      v = [p[0], p[1], p[2], p[3] === undefined ? 1 : p[3]];
    } else {
      cx.clearRect(0, 0, 1, 1);
      cx.fillStyle = "#000";
      cx.fillStyle = c;
      cx.fillRect(0, 0, 1, 1);
      const d = cx.getImageData(0, 0, 1, 1).data;
      v = [d[0], d[1], d[2], d[3] / 255];
    }
    cache.set(c, v);
    return v;
  };
  const over = (fg, bg) => {
    const a = fg[3];
    return [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a), 1];
  };
  const lum = ([r, g, b]) => {
    const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const ratio = (a, b) => {
    const x = lum(a), y = lum(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };
  const hex = (c) => "#" + c.slice(0, 3).map((n) => Math.round(n).toString(16).padStart(2, "0")).join("");
  const WHITE = [255, 255, 255, 1];

  const effectiveBg = (el) => {
    const layers = [];
    let uncertain = false;
    for (let n = el; n; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.backgroundImage !== "none") uncertain = true;
      const bg = rgba(cs.backgroundColor);
      if (bg[3] > 0) layers.push(bg);
      if (bg[3] >= 1) break;
    }
    let out = WHITE;
    for (let i = layers.length - 1; i >= 0; i--) out = over(layers[i], out);
    return { bg: out, uncertain };
  };
  const opacityOf = (el) => {
    let o = 1;
    for (let n = el; n; n = n.parentElement) o *= parseFloat(getComputedStyle(n).opacity);
    return o;
  };
  const visible = (el) => {
    if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const sel = (el) => {
    const cls = (el.getAttribute("class") || "").split(/\s+/).filter(Boolean).slice(0, 3).join(".");
    return el.tagName.toLowerCase() + (cls ? "." + cls : "");
  };
  const skip = (el) => !!el.closest("nextjs-portal, script, style, noscript, [data-audit-skip]");

  // ---- text contrast ------------------------------------------------------
  const textFails = new Map();
  let textChecked = 0;
  const seen = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.nodeValue.trim()) continue;
    const el = node.parentElement;
    if (!el || seen.has(el) || skip(el) || !visible(el)) continue;
    seen.add(el);
    const cs = getComputedStyle(el);
    const fgRaw = rgba(cs.color);
    const { bg, uncertain } = effectiveBg(el);
    const fg = over([fgRaw[0], fgRaw[1], fgRaw[2], fgRaw[3] * opacityOf(el)], bg);
    const size = parseFloat(cs.fontSize);
    const bold = parseInt(cs.fontWeight, 10) >= 700;
    const large = size >= 24 || (size >= 18.66 && bold);
    const need = large ? 3 : 4.5;
    const r = ratio(fg, bg);
    textChecked++;
    if (r < need) {
      const disabled = !!el.closest(":disabled, [aria-disabled=true]");
      const key = `${hex(fg)}|${hex(bg)}|${Math.round(size)}`;
      const e = textFails.get(key) ?? {
        fg: hex(fg), bg: hex(bg), ratio: +r.toFixed(2), required: need, size, count: 0, uncertainBg: uncertain, disabled, samples: [],
      };
      e.count++;
      if (e.samples.length < 3) e.samples.push({ el: sel(el), text: node.nodeValue.trim().slice(0, 40) });
      textFails.set(key, e);
    }
  }

  // ---- controls: placeholder + boundary contrast, labels, touch targets ---
  const placeholderFails = [];
  const boundaryFails = [];
  const unlabeled = [];
  const smallTargets = [];
  const controls = [...document.querySelectorAll("input:not([type=hidden]), select, textarea")].filter((e) => !skip(e) && visible(e));
  for (const el of controls) {
    const cs = getComputedStyle(el);
    const { bg } = effectiveBg(el);
    if (el.getAttribute("placeholder")) {
      const pc = rgba(getComputedStyle(el, "::placeholder").color);
      const fg = over([pc[0], pc[1], pc[2], pc[3]], bg);
      const r = ratio(fg, bg);
      if (r < 4.5) placeholderFails.push({ el: sel(el), placeholder: el.getAttribute("placeholder").slice(0, 30), fg: hex(fg), bg: hex(bg), ratio: +r.toFixed(2) });
    }
    if (!["checkbox", "radio"].includes(el.type)) {
      const bw = parseFloat(cs.borderTopWidth);
      const parentBg = el.parentElement ? effectiveBg(el.parentElement).bg : WHITE;
      const border = bw > 0 ? over(rgba(cs.borderTopColor), parentBg) : null;
      const rb = border ? ratio(border, parentBg) : 0;
      const rf = ratio(bg, parentBg);
      if (rb < 3 && rf < 3) boundaryFails.push({ el: sel(el), type: el.type, border: border ? hex(border) : "none", surround: hex(parentBg), borderRatio: +rb.toFixed(2), fillRatio: +rf.toFixed(2) });
    }
    const named = el.getAttribute("aria-label") || el.getAttribute("aria-labelledby") || el.getAttribute("title") ||
      (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)) || el.closest("label");
    if (!named) unlabeled.push({ el: sel(el), type: el.type, placeholder: el.getAttribute("placeholder") });
  }
  const interactive = [...document.querySelectorAll("a[href], button, [role=button], summary")].filter((e) => !skip(e) && visible(e));
  for (const el of interactive) {
    const r = el.getBoundingClientRect();
    const inlineLink = el.tagName === "A" && getComputedStyle(el).display === "inline"; // WCAG 2.5.8 inline exception
    if (!inlineLink && r.width > 1 && (r.width < 24 || r.height < 24)) smallTargets.push({ el: sel(el), w: Math.round(r.width), h: Math.round(r.height), label: (el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 30) });
    if (!el.getAttribute("aria-label") && !el.getAttribute("aria-labelledby") && !el.getAttribute("title") && !el.textContent.trim() && !el.querySelector("img[alt]:not([alt=''])")) {
      unlabeled.push({ el: sel(el), type: "interactive-no-name" });
    }
  }
  const under44 = interactive.filter((el) => { const r = el.getBoundingClientRect(); return r.width < 44 || r.height < 44; }).length;

  // ---- overflow -----------------------------------------------------------
  const main = document.querySelector("main") ?? document.documentElement;
  const scroller = main;
  const mainRect = main.getBoundingClientRect();
  const overflowing = [];
  for (const el of document.querySelectorAll("main *")) {
    if (skip(el) || !visible(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.right > mainRect.right + 1 || r.left < mainRect.left - 1) {
      let clipped = false;
      for (let p = el.parentElement; p && p !== main; p = p.parentElement) {
        const o = getComputedStyle(p).overflowX;
        if (o === "auto" || o === "scroll" || o === "hidden") { clipped = true; break; }
      }
      if (!clipped) overflowing.push({ el: sel(el), right: Math.round(r.right), limit: Math.round(mainRect.right), text: (el.textContent || "").trim().slice(0, 30) });
    }
  }
  // Truncated-without-ellipsis text: single-line elements whose content is wider than the box and not scrollable/ellipsised.
  const clippedText = [];
  for (const el of document.querySelectorAll("main *")) {
    if (skip(el) || !visible(el) || el.children.length) continue;
    if (!el.textContent.trim() || el.closest(".sr-only")) continue;
    const cs = getComputedStyle(el);
    if (el.scrollWidth > el.clientWidth + 1 && cs.overflowX === "hidden" && cs.textOverflow !== "ellipsis" && cs.display !== "inline") {
      clippedText.push({ el: sel(el), text: el.textContent.trim().slice(0, 40), scrollW: el.scrollWidth, clientW: el.clientWidth });
    }
  }

  // ---- number formatting --------------------------------------------------
  const paddedNumbers = [];
  for (const el of document.querySelectorAll("main *")) {
    if (el.children.length || skip(el) || !visible(el)) continue;
    const t = el.textContent.trim();
    if (/^[₹$€£+\-−]?0\d+%?$/.test(t) || /^[₹$€£+\-−]?0\d+[.,]\d+%?$/.test(t) || /^[₹$€£]\s?0\d+\b/.test(t)) paddedNumbers.push({ el: sel(el), text: t });
    if (/\bNaN\b|\bundefined\b|\[object Object\]|-0\b(?![.\d])/.test(t)) paddedNumbers.push({ el: sel(el), text: t, kind: "bad-value" });
  }

  return {
    textChecked,
    textFailures: [...textFails.values()].sort((a, b) => b.count - a.count),
    placeholderFails,
    boundaryFails,
    unlabeled,
    smallTargets,
    under44,
    interactiveCount: interactive.length,
    scrollOverflowX: scroller.scrollWidth - scroller.clientWidth,
    docOverflowX: document.documentElement.scrollWidth - window.innerWidth,
    overflowing: overflowing.slice(0, 8),
    clippedText: clippedText.slice(0, 8),
    paddedNumbers,
    title: document.title,
    h1: [...document.querySelectorAll("h1")].map((h) => h.textContent.trim()),
  };
}

// ---------------------------------------------------------------------------
fs.mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch();
const HIDE_DEV = "nextjs-portal{display:none!important}";

// Discover detail routes from the list pages (read-only).
let routes = STATIC_ROUTES;
if (flag("routes")) routes = flag("routes").split(",");
else {
  const ctx = await browser.newContext({ storageState: stateFile, viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  for (const parent of DETAIL_PARENTS) {
    try {
      await page.goto(`${base}/${parent}`, { waitUntil: "load", timeout: 90000 });
      await page.waitForTimeout(800);
      const href = await page.evaluate((p) => {
        const a = [...document.querySelectorAll(`a[href^="/${p}/"]`)].map((x) => x.getAttribute("href")).find((h) => /^\/[^/]+\/[^/?#]+$/.test(h));
        return a ?? null;
      }, parent);
      if (href) routes.push(href);
      else console.log(`no detail link found on /${parent}`);
    } catch (e) {
      console.log(`discovery failed for /${parent}: ${e.message.split("\n")[0]}`);
    }
  }
  await ctx.close();
}
console.log("routes:", routes.join(" "));

const results = [];
for (const vp of vps) {
  const [w, h] = vp.split("x").map(Number);
  const mobile = w <= 430;
  const ctx = await browser.newContext({
    storageState: stateFile,
    viewport: { width: w, height: h },
    deviceScaleFactor: 1,
    isMobile: mobile,
    hasTouch: mobile,
  });
  const page = await ctx.newPage();
  await page.addInitScript(() => { try { localStorage.setItem("theme", "light"); } catch {} });
  const dir = path.join(outDir, w >= 1280 ? "desktop" : w >= 768 ? "tablet" : "mobile");
  fs.mkdirSync(dir, { recursive: true });

  for (const route of routes) {
    const name = slug(route);
    const rec = { route, viewport: vp };
    try {
      const resp = await page.goto(`${base}${route}`, { waitUntil: "load", timeout: 90000 });
      await page.addStyleTag({ content: HIDE_DEV });
      await page.waitForTimeout(1100);
      rec.status = resp?.status();
      rec.finalUrl = new URL(page.url()).pathname;
      if (rec.finalUrl === "/login" && route !== "/login") { rec.error = "redirected to /login (session lost)"; results.push(rec); continue; }
      rec.audit = await page.evaluate(pageAudit);
      rec.mainScrollHeight = await page.evaluate(() => (document.querySelector("main") ?? document.documentElement).scrollHeight);
      await page.screenshot({ path: path.join(dir, `${name}__${vp}__viewport.png`) });
      if (fullShots.has(vp) && rec.mainScrollHeight > h - 70) {
        const tall = Math.min(rec.mainScrollHeight + 90, 7000);
        await page.setViewportSize({ width: w, height: tall });
        await page.waitForTimeout(350);
        await page.screenshot({ path: path.join(dir, `${name}__${vp}__full.png`) });
        await page.setViewportSize({ width: w, height: h });
      }
      if (fullShots.has(vp) && w < 1024 && route === "/") {
        const btn = page.locator('button[aria-label="Open navigation"]');
        if (await btn.isVisible().catch(() => false)) {
          await btn.click();
          await page.waitForTimeout(500);
          await page.screenshot({ path: path.join(dir, `nav-open__${vp}__viewport.png`) });
        }
      }
    } catch (e) {
      rec.error = e.message.split("\n")[0];
    }
    results.push(rec);
    const a = rec.audit;
    console.log(`${vp.padEnd(9)} ${route.padEnd(28)} ${rec.error ? "ERR " + rec.error : `text-fail:${a.textFailures.reduce((s, f) => s + f.count, 0)} ph:${a.placeholderFails.length} bnd:${a.boundaryFails.length} ovf:${a.overflowing.length}/${a.scrollOverflowX} small:${a.smallTargets.length} pad:${a.paddedNumbers.length}`}`);
  }
  await ctx.close();
  // Persist after every viewport so an interrupted run keeps what it already measured.
  fs.writeFileSync(path.join(outDir, `audit-${vp}.json`), JSON.stringify(results.filter((r) => r.viewport === vp), null, 2));
}
fs.writeFileSync(path.join(outDir, "audit.json"), JSON.stringify(results, null, 2));
await browser.close();
console.log("wrote", path.join(outDir, "audit.json"));
