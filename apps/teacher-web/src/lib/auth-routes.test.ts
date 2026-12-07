import { describe, expect, it } from "vitest";
import {
  classListPathFor,
  classroomPathFor,
  loginPathForPath,
  loginPathForRole,
  matchesPrefix,
  postLoginPath,
  safeNextPath,
} from "./auth-routes";

describe("matchesPrefix", () => {
  it("matches the prefix itself and paths beneath it only", () => {
    expect(matchesPrefix("/teacher", "/teacher")).toBe(true);
    expect(matchesPrefix("/teacher/dashboard", "/teacher")).toBe(true);
    expect(matchesPrefix("/teachers", "/teacher")).toBe(false);
    expect(matchesPrefix("/teacher-guide", "/teacher")).toBe(false);
  });
});

describe("login path selection", () => {
  it("picks the portal's own login page", () => {
    expect(loginPathForPath("/teacher/dashboard")).toBe("/login/teacher");
    expect(loginPathForPath("/student/classes")).toBe("/login/student");
    expect(loginPathForPath("/live/abc")).toBe("/login");
    expect(loginPathForPath("/teachers")).toBe("/login");
    expect(loginPathForRole("TEACHER")).toBe("/login/teacher");
    expect(loginPathForRole("STUDENT")).toBe("/login/student");
    expect(loginPathForRole("ADMIN")).toBe("/login");
  });
});

describe("safeNextPath", () => {
  it("accepts in-app paths with a query string", () => {
    expect(safeNextPath("/teacher/students?page=2")).toBe("/teacher/students?page=2");
  });

  it.each([
    ["absolute URL", "https://evil.example/teacher"],
    ["protocol-relative", "//evil.example"],
    ["backslash", "/\\evil.example"],
    ["control character", "/teacher/dash\nboard"],
    ["api route", "/api/auth/logout"],
    ["login page", "/login/teacher"],
    ["login rewrite", "/teacher/login"],
    ["register page", "/register/teacher"],
    ["empty", ""],
    ["not a path", "teacher/dashboard"],
  ])("rejects %s", (_label, value) => {
    expect(safeNextPath(value)).toBeNull();
  });

  it("rejects missing values and absurdly long ones", () => {
    expect(safeNextPath(null)).toBeNull();
    expect(safeNextPath(undefined)).toBeNull();
    expect(safeNextPath(`/${"a".repeat(3000)}`)).toBeNull();
  });
});

describe("postLoginPath", () => {
  it("returns the requested page when it belongs to the user's portal", () => {
    expect(postLoginPath("TEACHER", "/teacher/students")).toBe("/teacher/students");
    expect(postLoginPath("STUDENT", "/student/wallet")).toBe("/student/wallet");
  });

  it("allows shared pages for any role", () => {
    expect(postLoginPath("TEACHER", "/live/session-1")).toBe("/live/session-1");
    expect(postLoginPath("STUDENT", "/session/booking-1")).toBe("/session/booking-1");
  });

  it("falls back to the dashboard for another portal's page or an unsafe target", () => {
    expect(postLoginPath("TEACHER", "/student/dashboard")).toBe("/teacher/dashboard");
    expect(postLoginPath("STUDENT", "/teacher/dashboard")).toBe("/student/dashboard");
    expect(postLoginPath("TEACHER", "https://evil.example")).toBe("/teacher/dashboard");
    expect(postLoginPath("TEACHER", null)).toBe("/teacher/dashboard");
  });
});

describe("classListPathFor", () => {
  it("sends each role to a list its own portal serves, never another portal's", () => {
    expect(classListPathFor("STUDENT")).toBe("/student/classes");
    expect(classListPathFor("TEACHER")).toBe("/teacher/sessions");
    expect(classListPathFor("ADMIN")).toBe("/admin/dashboard");
  });
});

describe("classroomPathFor", () => {
  it("opens the student's classroom inside the student portal and everyone else's on the shared page", () => {
    expect(classroomPathFor("STUDENT", "s-1")).toBe("/student/live/s-1");
    expect(classroomPathFor("TEACHER", "s-1")).toBe("/live/s-1");
    expect(classroomPathFor("ADMIN", "s-1")).toBe("/live/s-1");
  });
});
