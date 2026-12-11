// 6. Registration burst — teacher-web. N different students, all at once, all
// from this one machine (so: one public IP, like a college network).
// Run seed-registration-proofs.mjs first with COUNT >= N. STAGING ONLY, with
// EMAIL_DELIVERY_MODE=mock on the server. See README.md.
//
//   VUS=200 BASE_URL=https://<staging-teacher-web> I_CONFIRM_NOT_PRODUCTION=yes \
//     k6 run tests/load/06-registration-burst.js
import http from "k6/http";
import { check } from "k6";
import { Counter } from "k6/metrics";
import { SharedArray } from "k6/data";
import exec from "k6/execution";
import { BASE_URL } from "./lib/common.js";

const students = new SharedArray("students", () => JSON.parse(open("./proofs.local.json")).students);
const VUS = Number(__ENV.VUS || 200);

const created = new Counter("accounts_created");
const rateLimited = new Counter("responses_429");
const serverErrors = new Counter("responses_5xx");

export const options = {
  scenarios: {
    burst: { executor: "per-vu-iterations", vus: VUS, iterations: 1, maxDuration: "5m" },
  },
  summaryTrendStats: ["med", "p(95)", "p(99)", "max"],
  thresholds: {
    accounts_created: [`count==${VUS}`],
    responses_429: ["count==0"],
    responses_5xx: ["count==0"],
    // Listed so k6 prints them per step.
    "http_req_duration{name:check-email}": ["max>=0"],
    "http_req_duration{name:send-otp}": ["max>=0"],
    "http_req_duration{name:register}": ["max>=0"],
  },
};

function count(res) {
  if (res.status === 429) rateLimited.add(1);
  if (res.status >= 500) serverErrors.add(1);
  return res;
}

export function setup() {
  if (students.length < VUS) throw new Error(`proofs.local.json holds ${students.length} students; need ${VUS}.`);
}

export default function () {
  const { email, token } = students[exec.scenario.iterationInTest];
  const json = { headers: { "Content-Type": "application/json" } };

  count(http.get(`${BASE_URL}/api/auth/check-email?email=${encodeURIComponent(email)}`, { tags: { name: "check-email" } }));
  count(http.post(`${BASE_URL}/api/auth/send-registration-otp`, JSON.stringify({ email }), { ...json, tags: { name: "send-otp" } }));

  const res = count(
    http.post(
      `${BASE_URL}/api/auth/register/student`,
      JSON.stringify({
        name: "Load Test",
        email,
        password: __ENV.STUDENT_PASSWORD || "Load-Test-Passw0rd!",
        dateOfBirth: "2000-01-01",
        languageToLearn: "Spanish",
        proficiencyLevel: "A1",
        verificationToken: token,
      }),
      { ...json, tags: { name: "register" }, timeout: "120s" }
    )
  );
  if (check(res, { "account created": (r) => r.status === 201 })) created.add(1);
}
