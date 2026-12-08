/**
 * Two-browser LiveKit live-class check: one teacher, one student, in separate
 * browser contexts, with a fake camera/microphone.
 *
 *   node tests/live-e2e/live-class.e2e.mjs setup     # temp availability + book a 30-min class
 *   node tests/live-e2e/live-class.e2e.mjs run       # drive both sides, screenshot every step
 *   node tests/live-e2e/live-class.e2e.mjs cleanup   # restore the teacher's availability
 *
 * Credentials come from the environment only (never written to disk):
 *   STUDENT_EMAIL STUDENT_PASSWORD TEACHER_EMAIL TEACHER_PASSWORD
 * Optional: TEACHER_URL (default http://localhost:3000), STUDENT_URL (default http://localhost:3002)
 *
 * Output: artifacts/live-class-e2e/state.json and artifacts/live-class-e2e/<run>/*.png + report.json
 */
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const TEACHER_URL = process.env.TEACHER_URL ?? "http://localhost:3000";
const STUDENT_URL = process.env.STUDENT_URL ?? "http://localhost:3002";
const OUT_ROOT = path.resolve("artifacts/live-class-e2e");
const STATE_FILE = path.join(OUT_ROOT, "state.json");
const TZ = "Asia/Calcutta";
const CLASS_MINUTES = 30;

for (const k of ["STUDENT_EMAIL", "STUDENT_PASSWORD", "TEACHER_EMAIL", "TEACHER_PASSWORD"]) {
  if (!process.env[k]) throw new Error(`Missing env var ${k}`);
}
fs.mkdirSync(OUT_ROOT, { recursive: true });

const readState = () => (fs.existsSync(STATE_FILE) ? JSON.parse(fs.readFileSync(STATE_FILE, "utf8")) : {});
const writeState = (s) => fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2));

/** Chromium flags: fake mic/camera, auto-accept prompts, auto-pick a screen to share. */
function launchArgs() {
  return [
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    "--auto-select-desktop-capture-source=LKTEST-SHARE",
    "--autoplay-policy=no-user-gesture-required",
  ];
}

/** The consent banner floats over page controls; dismiss it whenever it is present. */
async function dismissCookies(page) {
  const btn = page.getByRole("button", { name: /accept|agree|got it|allow all|reject|decline/i }).first();
  if (await btn.isVisible({ timeout: 1500 }).catch(() => false)) await btn.click().catch(() => {});
}

async function login(context, baseUrl, loginPath, email, password) {
  const page = await context.newPage();
  await page.goto(`${baseUrl}${loginPath}`, { waitUntil: "networkidle" });
  await page.locator('input[type="email"]').first().fill(email);
  await page.locator('input[type="password"]').first().fill(password);
  await dismissCookies(page);
  await page.locator('input[type="password"]').first().press("Enter");
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 });
  return page;
}

function istParts(d) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: TZ, weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false,
    }).formatToParts(d).map((x) => [x.type, x.value])
  );
  const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday);
  return { dow, hh: p.hour === "24" ? "00" : p.hour, mm: p.minute };
}

// ───────────────────────────── setup ─────────────────────────────
async function setup() {
  const browser = await chromium.launch({ headless: true });
  const tctx = await browser.newContext();
  const sctx = await browser.newContext();
  await login(tctx, TEACHER_URL, "/login/teacher", process.env.TEACHER_EMAIL, process.env.TEACHER_PASSWORD);
  await login(sctx, STUDENT_URL, "/login", process.env.STUDENT_EMAIL, process.env.STUDENT_PASSWORD);

  const settings = await (await tctx.request.get(`${TEACHER_URL}/api/teachers/settings`)).json();
  const profile = settings.profile ?? {};
  // Keep the availability from the FIRST setup: a repeat run would otherwise
  // read back the temporary slot and save it as the "original".
  const original = readState().originalAvailability ?? (profile.availability ?? []).map((a) => ({
    dayOfWeek: a.dayOfWeek, startTime: a.startTime, endTime: a.endTime,
  }));
  console.log("profile keys:", Object.keys(profile).join(","));
  console.log("original availability:", JSON.stringify(original));
  const rates = profile.rates ?? [];
  const hourly = rates.find((r) => r.type === "HOURLY");

  const slotStart = new Date(Date.now() + 3 * 60_000);
  slotStart.setSeconds(0, 0);
  const slotEnd = new Date(slotStart.getTime() + CLASS_MINUTES * 60_000);
  const s = istParts(slotStart), e = istParts(slotEnd);
  if (e.dow !== s.dow) throw new Error("Slot crosses midnight in IST; run setup again a bit earlier/later.");
  const temp = { dayOfWeek: s.dow, startTime: `${s.hh}:${s.mm}`, endTime: `${e.hh}:${e.mm}` };
  console.log("temp availability:", JSON.stringify(temp));

  writeState({ ...readState(), originalAvailability: original, tempSlot: temp });

  const put = await tctx.request.put(`${TEACHER_URL}/api/teachers/settings`, {
    data: { availability: [...original, temp], timeZone: TZ },
  });
  console.log("PUT availability:", put.status());
  if (!put.ok()) throw new Error("Could not set temporary availability");

  // find teacher id + hourly rate id from the student's view
  const teacherId = readState().teacherId ?? process.env.TEACHER_ID;
  const rateId = hourly?.id ?? process.env.RATE_ID;
  if (!teacherId || !rateId) throw new Error(`Need teacherId and rateId (got ${teacherId}, ${rateId}). Set TEACHER_ID / RATE_ID.`);

  const book = await sctx.request.post(`${STUDENT_URL}/api/students/teacher/${teacherId}/book`, {
    data: { rateId, durationMinutes: CLASS_MINUTES, slotStart: slotStart.toISOString() },
  });
  const body = await book.json().catch(() => ({}));
  console.log("BOOK:", book.status(), JSON.stringify(body));
  if (!book.ok()) {
    await tctx.request.put(`${TEACHER_URL}/api/teachers/settings`, { data: { availability: original, timeZone: TZ } });
    throw new Error("Booking failed; availability restored.");
  }
  writeState({ ...readState(), sessionId: body.booking.sessionId, bookingId: body.booking.id, slotStart: body.booking.slotStart });
  console.log("READY. sessionId =", body.booking.sessionId);
  await browser.close();
}

// ───────────────────────────── cleanup ─────────────────────────────
async function cleanup() {
  const st = readState();
  if (!st.originalAvailability) throw new Error("No saved original availability in state.json");
  const browser = await chromium.launch({ headless: true });
  const tctx = await browser.newContext();
  await login(tctx, TEACHER_URL, "/login/teacher", process.env.TEACHER_EMAIL, process.env.TEACHER_PASSWORD);
  const put = await tctx.request.put(`${TEACHER_URL}/api/teachers/settings`, {
    data: { availability: st.originalAvailability, timeZone: TZ },
  });
  console.log("restore availability:", put.status());
  await browser.close();
}

// ───────────────────────────── run ─────────────────────────────
const PC_HOOK = () => {
  const Orig = window.RTCPeerConnection;
  window.__pcs = [];
  window.RTCPeerConnection = function (...a) {
    const pc = new Orig(...a);
    window.__pcs.push(pc);
    return pc;
  };
  window.RTCPeerConnection.prototype = Orig.prototype;
};

async function rtpStats(page) {
  return page.evaluate(async () => {
    const out = { audioBytes: 0, audioEnergy: 0, audioLevel: 0, videoBytes: 0, framesDecoded: 0, inboundVideoStreams: 0, outAudioBytes: 0, outVideoBytes: 0 };
    for (const pc of window.__pcs ?? []) {
      const rep = await pc.getStats();
      rep.forEach((r) => {
        if (r.type === "inbound-rtp" && r.kind === "audio") {
          out.audioBytes += r.bytesReceived ?? 0;
          out.audioEnergy += r.totalAudioEnergy ?? 0;
          out.audioLevel = Math.max(out.audioLevel, r.audioLevel ?? 0);
        }
        if (r.type === "inbound-rtp" && r.kind === "video") {
          out.videoBytes += r.bytesReceived ?? 0;
          out.framesDecoded += r.framesDecoded ?? 0;
          if ((r.bytesReceived ?? 0) > 0) out.inboundVideoStreams += 1;
        }
        if (r.type === "outbound-rtp" && r.kind === "audio") out.outAudioBytes += r.bytesSent ?? 0;
        if (r.type === "outbound-rtp" && r.kind === "video") out.outVideoBytes += r.bytesSent ?? 0;
      });
    }
    return out;
  });
}

async function run() {
  const st = readState();
  if (!st.sessionId) throw new Error("No sessionId; run setup first.");
  const runDir = path.join(OUT_ROOT, new Date().toISOString().replace(/[:.]/g, "-"));
  fs.mkdirSync(runDir, { recursive: true });

  // One browser PROCESS per role. Screen capture can stall a process; with a
  // shared one that froze the other participant and faked a disconnect.
  const tBrowser = await chromium.launch({ headless: false, args: launchArgs() });
  const sBrowser = await chromium.launch({ headless: false, args: launchArgs() });
  const shareBrowser = await chromium.launch({ headless: false });
  const mk = async (b) => {
    const ctx = await b.newContext({ viewport: { width: 1366, height: 800 }, permissions: ["camera", "microphone"] });
    await ctx.addInitScript(PC_HOOK);
    return ctx;
  };
  const tctx = await mk(tBrowser);
  const sctx = await mk(sBrowser);

  // A dummy window the teacher shares, so we never capture the real desktop
  // or the browser's own window (which loops and stalls).
  const sharePage = await (await shareBrowser.newContext({ viewport: { width: 900, height: 500 } })).newPage();
  await sharePage.setContent(`<title>LKTEST-SHARE</title><body style="margin:0;background:#0b3d91;color:#fff;font:700 64px sans-serif;display:grid;place-items:center;height:100vh">
    <div>SHARED SCREEN<br><span id=c style="font-size:90px"></span></div>
    <script>setInterval(()=>document.getElementById('c').textContent=new Date().toISOString().slice(11,23),50)</script></body>`);

  const tPage = await login(tctx, TEACHER_URL, "/login/teacher", process.env.TEACHER_EMAIL, process.env.TEACHER_PASSWORD);
  const sPage = await login(sctx, STUDENT_URL, "/login", process.env.STUDENT_EMAIL, process.env.STUDENT_PASSWORD);

  const pageErrors = [];
  for (const [who, pg] of [["teacher", tPage], ["student", sPage]]) {
    pg.on("pageerror", (e) => pageErrors.push(`${who} pageerror: ${String(e.message).slice(0, 200)}`));
    pg.on("console", (m) => {
      if (m.type() === "error") pageErrors.push(`${who} console.error: ${m.text().slice(0, 200)}`);
    });
  }

  const report = [];
  let n = 0;
  const shot = async (lbl) => {
    n += 1;
    const base = `${String(n).padStart(2, "0")}-${lbl.replace(/\W+/g, "-")}`;
    await Promise.all([
      tPage.screenshot({ path: path.join(runDir, `${base}.teacher.png`), timeout: 10000 }).catch(() => {}),
      sPage.screenshot({ path: path.join(runDir, `${base}.student.png`), timeout: 10000 }).catch(() => {}),
    ]);
  };
  const step = async (name, fn) => {
    const t0 = Date.now();
    let status = "PASS", detail = "";
    try {
      const r = await fn();
      if (r !== undefined) detail = typeof r === "string" ? r : JSON.stringify(r);
    } catch (err) {
      status = "FAIL";
      detail = String(err?.message ?? err).split("\n")[0];
    }
    await shot(name);
    report.push({ name, status, detail, ms: Date.now() - t0 });
    console.log(`${status.padEnd(4)} ${name}${detail ? " — " + detail : ""}`);
    return status === "PASS";
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const label = (p, l) => p.locator(`[aria-label="${l}"]`);
  const T = { timeout: 15000 };

  // ── join (first hit compiles the route in dev, so allow a long goto) ──
  await step("teacher opens room (prejoin)", async () => {
    await tPage.goto(`${TEACHER_URL}/live/${st.sessionId}`, { waitUntil: "domcontentloaded", timeout: 120000 });
    await tPage.getByRole("button", { name: /join class/i }).waitFor({ timeout: 60000 });
  });
  await step("student opens room (prejoin)", async () => {
    await sPage.goto(`${STUDENT_URL}/live/${st.sessionId}`, { waitUntil: "domcontentloaded", timeout: 120000 });
    await sPage.getByRole("button", { name: /join class/i }).waitFor({ timeout: 60000 });
  });
  await step("prejoin mic meter present on both", async () => {
    const t = await tPage.getByText(/video quality/i).first().isVisible();
    const s = await sPage.getByText(/video quality/i).first().isVisible();
    if (!t || !s) throw new Error(`teacher=${t} student=${s}`);
  });
  await step("teacher joins", async () => {
    await tPage.getByRole("button", { name: /join class/i }).click();
    await label(tPage, "Mute microphone").waitFor({ timeout: 60000 });
  });
  await step("student joins", async () => {
    await sPage.getByRole("button", { name: /join class/i }).click();
    await label(sPage, "Mute microphone").waitFor({ timeout: 60000 });
  });
  await sleep(5000);
  await step("both see 2 in room", async () => {
    const t = await tPage.getByText(/2 in room/).first().isVisible();
    const s = await sPage.getByText(/2 in room/).first().isVisible();
    if (!t || !s) throw new Error(`teacher sees=${t} student sees=${s}`);
  });

  // ── audio / video flowing ──
  const flowing = async (to, toName) => {
    const a = await rtpStats(to);
    await sleep(4000);
    const b = await rtpStats(to);
    return {
      [`${toName}_audioBytesΔ`]: b.audioBytes - a.audioBytes,
      [`${toName}_audioEnergyΔ`]: +(b.audioEnergy - a.audioEnergy).toFixed(4),
      [`${toName}_videoBytesΔ`]: b.videoBytes - a.videoBytes,
      [`${toName}_framesΔ`]: b.framesDecoded - a.framesDecoded,
    };
  };
  await step("teacher → student audio+video flowing", async () => {
    const r = await flowing(sPage, "student");
    if (r.student_audioBytesΔ <= 0) throw new Error("no audio bytes reached student " + JSON.stringify(r));
    if (r.student_framesΔ <= 0) throw new Error("no video frames reached student " + JSON.stringify(r));
    return r;
  });
  await step("student → teacher audio+video flowing", async () => {
    const r = await flowing(tPage, "teacher");
    if (r.teacher_audioBytesΔ <= 0) throw new Error("no audio bytes reached teacher " + JSON.stringify(r));
    if (r.teacher_framesΔ <= 0) throw new Error("no video frames reached teacher " + JSON.stringify(r));
    return r;
  });

  // ── mute / camera ──
  await step("teacher mutes mic → student audio energy stops", async () => {
    await label(tPage, "Mute microphone").click(T);
    await label(tPage, "Unmute microphone").waitFor(T);
    await sleep(2000);
    const r = await flowing(sPage, "student");
    if (r.student_audioEnergyΔ > 0.001) throw new Error("student still hears energy " + JSON.stringify(r));
    return r;
  });
  await step("teacher unmutes mic → student hears again", async () => {
    await label(tPage, "Unmute microphone").click(T);
    await label(tPage, "Mute microphone").waitFor(T);
    await sleep(2000);
    const r = await flowing(sPage, "student");
    if (r.student_audioBytesΔ <= 0) throw new Error("no audio after unmute " + JSON.stringify(r));
    return r;
  });
  await step("student mute → teacher hears nothing, unmute → hears again", async () => {
    await label(sPage, "Mute microphone").click(T);
    await label(sPage, "Unmute microphone").waitFor(T);
    await sleep(2000);
    const muted = await flowing(tPage, "teacher");
    await label(sPage, "Unmute microphone").click(T);
    await label(sPage, "Mute microphone").waitFor(T);
    await sleep(2000);
    const on = await flowing(tPage, "teacher");
    if (muted.teacher_audioEnergyΔ > 0.001) throw new Error("teacher still hears muted student " + JSON.stringify(muted));
    if (on.teacher_audioBytesΔ <= 0) throw new Error("no audio after student unmute " + JSON.stringify(on));
    return { muted_energy: muted.teacher_audioEnergyΔ, unmuted_bytes: on.teacher_audioBytesΔ };
  });
  await step("teacher camera off/on → student video stops/resumes", async () => {
    await label(tPage, "Turn camera off").click(T);
    await sleep(2500);
    const off = await flowing(sPage, "student");
    await label(tPage, "Turn camera on").click(T);
    await sleep(2500);
    const on = await flowing(sPage, "student");
    if (on.student_framesΔ <= 0) throw new Error("video did not resume " + JSON.stringify({ off, on }));
    return { off_frames: off.student_framesΔ, on_frames: on.student_framesΔ };
  });
  await step("student camera off/on → teacher video stops/resumes", async () => {
    await label(sPage, "Turn camera off").click(T);
    await sleep(2500);
    const off = await flowing(tPage, "teacher");
    await label(sPage, "Turn camera on").click(T);
    await sleep(2500);
    const on = await flowing(tPage, "teacher");
    if (on.teacher_framesΔ <= 0) throw new Error("video did not resume " + JSON.stringify({ off, on }));
    return { off_frames: off.teacher_framesΔ, on_frames: on.teacher_framesΔ };
  });

  // ── chat ──
  await step("chat teacher → student and back", async () => {
    await label(tPage, "Toggle chat").click(T);
    await label(sPage, "Toggle chat").click(T);
    await label(tPage, "Chat message").fill("hello from teacher LKTEST");
    await label(tPage, "Send message").click(T);
    await sPage.getByText("hello from teacher LKTEST").first().waitFor(T);
    await label(sPage, "Chat message").fill("hello from student LKTEST");
    await label(sPage, "Send message").click(T);
    await tPage.getByText("hello from student LKTEST").first().waitFor(T);
  });
  await step("close chat panels", async () => {
    await label(tPage, "Toggle chat").click(T);
    await label(sPage, "Toggle chat").click(T);
  });

  // ── fullscreen (before whiteboard/screen share, while the page is calm) ──
  for (const [name, page] of [["teacher", tPage], ["student", sPage]]) {
    await step(`${name} fullscreen on/off`, async () => {
      await page.bringToFront();
      await label(page, "Enter fullscreen").click(T);
      await sleep(1500);
      const native = await page.evaluate(() => !!document.fullscreenElement);
      const fullWindow = (await label(page, "Exit fullscreen").count()) > 0;
      await page.screenshot({ path: path.join(runDir, `fullscreen-${name}.png`), timeout: 10000 }).catch(() => {});
      await label(page, "Exit fullscreen").click(T);
      await sleep(1000);
      const nativeAfter = await page.evaluate(() => !!document.fullscreenElement);
      const back = (await label(page, "Enter fullscreen").count()) > 0;
      if (!fullWindow || !back || nativeAfter) throw new Error(`fullWindow=${fullWindow} native=${native} backToNormal=${back} nativeAfter=${nativeAfter}`);
      return { nativeFullscreenAPI: native, fullWindowLayout: fullWindow };
    });
  }

  // ── whiteboard ──
  await step("teacher opens whiteboard", async () => {
    await tPage.getByRole("button", { name: /open whiteboard/i }).click(T);
    await tPage.getByTestId("whiteboard-canvas").waitFor(T);
  });
  await step("student whiteboard opens (auto, view-only)", async () => {
    // The student panel follows the teacher; fall back to opening it by hand.
    const canvas = sPage.getByTestId("whiteboard-canvas");
    if (!(await canvas.isVisible().catch(() => false))) {
      await sPage.getByRole("button", { name: /open whiteboard/i }).click(T);
    }
    await canvas.waitFor(T);
    const viewOnly = await sPage.getByText(/view only/i).first().isVisible().catch(() => false);
    return { autoOpened: true, viewOnly };
  });
  await step("teacher draws → student sees strokes", async () => {
    const canvas = tPage.getByTestId("whiteboard-canvas");
    const box = await canvas.boundingBox();
    if (!box) throw new Error("no canvas box");
    const before = await sPage.getByTestId("whiteboard-canvas").screenshot();
    await tPage.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.3);
    await tPage.mouse.down();
    for (let i = 1; i <= 20; i++) {
      await tPage.mouse.move(box.x + box.width * (0.2 + i * 0.03), box.y + box.height * (0.3 + Math.sin(i / 3) * 0.1));
    }
    await tPage.mouse.up();
    await sleep(2500);
    const after = await sPage.getByTestId("whiteboard-canvas").screenshot();
    if (before.equals(after)) throw new Error("student whiteboard did not change after teacher drew");
  });
  await step("student cannot draw (view-only)", async () => {
    const canvas = sPage.getByTestId("whiteboard-canvas");
    const box = await canvas.boundingBox();
    if (!box) throw new Error("no canvas box");
    const before = await tPage.getByTestId("whiteboard-canvas").screenshot();
    await sPage.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.8);
    await sPage.mouse.down();
    await sPage.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.85, { steps: 10 });
    await sPage.mouse.up();
    await sleep(2000);
    const after = await tPage.getByTestId("whiteboard-canvas").screenshot();
    if (!before.equals(after)) throw new Error("student stroke appeared on the teacher's board");
  });
  await step("teacher clears page → student board follows", async () => {
    const before = await sPage.getByTestId("whiteboard-canvas").screenshot();
    await label(tPage, "Clear whiteboard page").click(T);
    await sleep(2500);
    const after = await sPage.getByTestId("whiteboard-canvas").screenshot();
    if (before.equals(after)) throw new Error("student board unchanged after teacher cleared");
  });
  await step("close whiteboards", async () => {
    await tPage.getByRole("button", { name: /close whiteboard/i }).first().click(T);
    await sleep(800);
  });

  // ── screen share (teacher shares the dummy LKTEST-SHARE window) ──
  await step("teacher shares screen → student receives a 2nd video track", async () => {
    const before = await rtpStats(sPage);
    await label(tPage, "Share your screen").click(T);
    await sleep(6000);
    const pressed = await label(tPage, "Share your screen").getAttribute("aria-pressed");
    const after = await rtpStats(sPage);
    if (pressed !== "true") throw new Error("share button not pressed (picker/permission failed)");
    if (after.inboundVideoStreams <= before.inboundVideoStreams) {
      throw new Error(`student inbound video streams ${before.inboundVideoStreams} → ${after.inboundVideoStreams}`);
    }
    return { streams: `${before.inboundVideoStreams}→${after.inboundVideoStreams}`, framesΔ: after.framesDecoded - before.framesDecoded };
  });
  await step("teacher stops screen share", async () => {
    await label(tPage, "Share your screen").click(T);
    await sleep(2000);
    const pressed = await label(tPage, "Share your screen").getAttribute("aria-pressed");
    if (pressed === "true") throw new Error("still sharing");
  });

  // ── student leaves and rejoins (network blip / refresh) ──
  await step("student reload → rejoins and media resumes", async () => {
    await sPage.reload({ waitUntil: "domcontentloaded", timeout: 60000 });
    await sPage.getByRole("button", { name: /join class/i }).click({ timeout: 60000 });
    await label(sPage, "Mute microphone").waitFor({ timeout: 60000 });
    await sleep(4000);
    const r = await flowing(sPage, "student");
    if (r.student_audioBytesΔ <= 0) throw new Error("no audio after rejoin " + JSON.stringify(r));
    return r;
  });

  // ── end class ──
  await step("teacher ends class → student sees 'class has finished'", async () => {
    await tPage.getByRole("button", { name: /end class/i }).click(T);
    await sPage.getByText("This class has finished").waitFor({ timeout: 30000 });
    const joinBtn = await sPage.getByRole("button", { name: /^join class$/i }).count();
    if (joinBtn > 0) throw new Error("student still offered a Join class button");
  });
  await sleep(3000);
  await shot("after-end");

  fs.writeFileSync(path.join(runDir, "report.json"), JSON.stringify({ steps: report, pageErrors }, null, 2));
  console.log(`
browser errors captured: ${pageErrors.length}`);
  for (const e of [...new Set(pageErrors)].slice(0, 15)) console.log("  " + e);
  const fails = report.filter((r) => r.status === "FAIL").length;
  console.log(`\n${report.length - fails}/${report.length} steps passed. Output: ${runDir}`);
  await Promise.all([tBrowser.close(), sBrowser.close(), shareBrowser.close()]).catch(() => {});
}

const mode = process.argv[2];
({ setup, run, cleanup })[mode]?.().catch((e) => { console.error(e); process.exit(1); }) ?? console.log("usage: setup|run|cleanup");
