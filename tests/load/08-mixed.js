// 8. Mixed load — signed-in users keep working while a registration burst runs.
// Compare dashboard p95 with BURST=0 (quiet) and BURST=1. STAGING ONLY.
//
//   STUDENT_EMAILS=... STUDENT_PASSWORD=... TEACHER_EMAILS=... TEACHER_PASSWORD=... \
//   BASE_URL=https://<staging-teacher-web> I_CONFIRM_NOT_PRODUCTION=yes BURST=1 \
//     k6 run tests/load/08-mixed.js
//
// Optional: ADMIN_URL + ADMIN_COOKIE (a staging admin session cookie) adds
// admin requests. Booking writes are covered by 03-book-class.js, which can be
// run alongside.
import http from "k6/http";
import { check, sleep } from "k6";
import { SharedArray } from "k6/data";
import exec from "k6/execution";
import { BASE_URL, STUDENT_EMAILS, STUDENT_PASSWORD } from "./lib/common.js";

const BURST = __ENV.BURST === "1";
const TEACHER_EMAILS = (__ENV.TEACHER_EMAILS || "").split(",").filter(Boolean);
const fresh = new SharedArray("fresh", () => (BURST ? JSON.parse(open("./proofs.local.json")).students : []));

const steady = (vus, fn) => ({ executor: "constant-vus", vus, duration: "3m", exec: fn });

export const options = {
  scenarios: {
    browsing: steady(100, "browse"),
    studentDashboards: steady(50, "studentDashboard"),
    ...(TEACHER_EMAILS.length ? { teachers: steady(20, "teacherDashboard") } : {}),
    ...(__ENV.ADMIN_URL ? { admin: steady(2, "admin") } : {}),
    ...(BURST
      ? { registrations: { executor: "per-vu-iterations", vus: Math.min(200, fresh.length), iterations: 1, startTime: "1m", exec: "register" } }
      : {}),
  },
  summaryTrendStats: ["med", "p(95)", "p(99)", "max"],
  thresholds: {
    "http_req_failed{name:dashboard}": ["rate<0.01"],
    "http_req_duration{name:dashboard}": ["max>=0"],
    "http_req_duration{name:register}": ["max>=0"],
  },
};

const json = { headers: { "Content-Type": "application/json" } };

function signIn(email, password) {
  const res = http.post(`${BASE_URL}/api/auth/login`, JSON.stringify({ email, password }), { ...json, tags: { name: "login" } });
  const cookie = res.cookies.lm_teacher_access_token;
  return cookie && cookie.length ? cookie[0].value : null;
}

export function setup() {
  const students = STUDENT_EMAILS.map((e) => signIn(e, STUDENT_PASSWORD)).filter(Boolean);
  const teachers = TEACHER_EMAILS.map((e) => signIn(e, __ENV.TEACHER_PASSWORD)).filter(Boolean);
  if (!students.length) throw new Error("No student could sign in. Set STUDENT_EMAILS and STUDENT_PASSWORD.");
  return { students, teachers };
}

function get(path, token, name) {
  const res = http.get(`${BASE_URL}${path}`, { headers: { Cookie: `lm_teacher_access_token=${token}` }, tags: { name } });
  check(res, { "not a server error": (r) => r.status < 500 });
}

const pick = (list) => list[exec.vu.idInTest % list.length];

export function browse() {
  http.get(`${BASE_URL}/`, { tags: { name: "home" } });
  sleep(3 + Math.random() * 4);
}

export function studentDashboard(data) {
  get("/api/students/dashboard", pick(data.students), "dashboard");
  get("/api/students/classes?filter=upcoming", pick(data.students), "classes");
  sleep(3 + Math.random() * 2);
}

export function teacherDashboard(data) {
  get("/api/teachers/dashboard", pick(data.teachers), "teacher-dashboard");
  sleep(5);
}

export function admin() {
  const res = http.get(`${__ENV.ADMIN_URL}/`, { headers: { Cookie: __ENV.ADMIN_COOKIE || "" }, tags: { name: "admin" } });
  check(res, { "not a server error": (r) => r.status < 500 });
  sleep(5);
}

export function register() {
  const { email, token } = fresh[exec.scenario.iterationInTest];
  http.post(`${BASE_URL}/api/auth/send-registration-otp`, JSON.stringify({ email }), { ...json, tags: { name: "send-otp" } });
  const res = http.post(
    `${BASE_URL}/api/auth/register/student`,
    JSON.stringify({ name: "Load Test", email, password: "Load-Test-Passw0rd!", dateOfBirth: "2000-01-01", languageToLearn: "Spanish", proficiencyLevel: "A1", verificationToken: token }),
    { ...json, tags: { name: "register" }, timeout: "120s" }
  );
  check(res, { "account created": (r) => r.status === 201 });
}
