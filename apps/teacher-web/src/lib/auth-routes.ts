import type { Role } from "@/types";

const ROLE_PREFIX: Partial<Record<Role, string>> = {
  TEACHER: "/teacher",
  STUDENT: "/student",
};

// Pages every signed-in role may be sent to after login.
const SHARED_PREFIXES = ["/live", "/session", "/profile"];

// Pages that must never be a post-login destination: sending a signed-in user
// back to one of them would bounce them between it and their dashboard.
const AUTH_PAGE_PREFIXES = [
  "/login",
  "/teacher/login",
  "/student/login",
  "/register",
  "/forgot-password",
  "/verify-email",
  "/onboarding",
];

const MAX_NEXT_LENGTH = 2048;

/** True when `pathname` is `prefix` or a path beneath it (so "/teachers" does not match "/teacher"). */
export function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/** The login page for the portal a path belongs to. */
export function loginPathForPath(pathname: string): string {
  if (matchesPrefix(pathname, "/teacher")) return "/login/teacher";
  if (matchesPrefix(pathname, "/student")) return "/login/student";
  return "/login";
}

export function loginPathForRole(role: Role): string {
  return role === "TEACHER" ? "/login/teacher" : role === "STUDENT" ? "/login/student" : "/login";
}

export function dashboardPathFor(role: Role): string {
  switch (role) {
    case "STUDENT":
      return "/student/dashboard";
    case "TEACHER":
      return "/teacher/dashboard";
    case "ADMIN":
      return "/admin/dashboard";
    default:
      return "/login";
  }
}

/**
 * Where someone goes when they leave a live class, or when a class they were
 * sent to no longer exists. Each role has its own list: sending a student to
 * /teacher/sessions only bounces them through the proxy to their dashboard.
 */
export function classListPathFor(role: Role): string {
  switch (role) {
    case "STUDENT":
      return "/student/classes";
    case "ADMIN":
      return "/admin/dashboard";
    default:
      return "/teacher/sessions";
  }
}

/** The classroom page a role is meant to open; students use the page inside their own shell. */
export function classroomPathFor(role: Role, classSessionId: string): string {
  return role === "STUDENT" ? `/student/live/${classSessionId}` : `/live/${classSessionId}`;
}

function hasControlCharacter(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/**
 * Accepts only a same-origin, in-app path. Anything else (absolute URLs,
 * protocol-relative "//host", backslash tricks, API routes, auth pages) is
 * rejected so a crafted `?next=` can neither leave the site nor loop.
 */
export function safeNextPath(raw: string | null | undefined): string | null {
  if (!raw || raw.length > MAX_NEXT_LENGTH) return null;
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return null;
  if (hasControlCharacter(raw)) return null;

  const path = raw.split(/[?#]/)[0] ?? "";
  if (matchesPrefix(path, "/api")) return null;
  if (AUTH_PAGE_PREFIXES.some((prefix) => matchesPrefix(path, prefix))) return null;
  return raw;
}

/**
 * Where to send a user who has just authenticated: the page they originally
 * asked for if it belongs to their portal, otherwise their dashboard.
 */
export function postLoginPath(role: Role, rawNext: string | null | undefined): string {
  const next = safeNextPath(rawNext);
  if (next) {
    const path = next.split(/[?#]/)[0] ?? "";
    const rolePrefix = ROLE_PREFIX[role];
    const allowed =
      (rolePrefix !== undefined && matchesPrefix(path, rolePrefix)) ||
      SHARED_PREFIXES.some((prefix) => matchesPrefix(path, prefix));
    if (allowed) return next;
  }
  return dashboardPathFor(role);
}
