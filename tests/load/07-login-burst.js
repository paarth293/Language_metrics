// 7. Login burst — teacher-web. N different accounts sign in at once. Uses the
// accounts made by 06-registration-burst.js. STAGING ONLY.
//
//   VUS=200 BASE_URL=https://<staging-teacher-web> I_CONFIRM_NOT_PRODUCTION=yes \
//     k6 run tests/load/07-login-burst.js
//
// One machine is one IP, limited to 300 logins a minute. For 500+ either raise
// RATE_LIMIT_LOGIN_IP_PER_MINUTE on staging or use several load generators.
// VUS above the number of accounts reuses them.
import http from "k6/http";
import { check } from "k6";
import { Counter } from "k6/metrics";
import { SharedArray } from "k6/data";
import exec from "k6/execution";
import { BASE_URL } from "./lib/common.js";

const students = new SharedArray("students", () => JSON.parse(open("./proofs.local.json")).students);
const VUS = Number(__ENV.VUS || 200);

const rateLimited = new Counter("responses_429");
const serverErrors = new Counter("responses_5xx");

export const options = {
  scenarios: {
    burst: { executor: "per-vu-iterations", vus: VUS, iterations: 1, maxDuration: "5m" },
  },
  summaryTrendStats: ["med", "p(95)", "p(99)", "max"],
  thresholds: {
    checks: ["rate>0.99"],
    responses_5xx: ["count==0"],
  },
};

export default function () {
  const { email } = students[exec.scenario.iterationInTest % students.length];
  const res = http.post(
    `${BASE_URL}/api/auth/login`,
    JSON.stringify({ email, password: __ENV.STUDENT_PASSWORD || "Load-Test-Passw0rd!", role: "STUDENT" }),
    { headers: { "Content-Type": "application/json" }, tags: { name: "login" }, timeout: "120s" }
  );
  if (res.status === 429) rateLimited.add(1);
  if (res.status >= 500) serverErrors.add(1);
  check(res, { "signed in": (r) => r.status === 200 });
}
