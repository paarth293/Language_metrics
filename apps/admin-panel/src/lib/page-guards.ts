import { notFound } from "next/navigation";
import { requireAdmin } from "./guards";
import type { Permission } from "./permissions";
import { hasPermission, type SessionUser } from "./rbac";

/**
 * Page-level authorization for server components under (dashboard).
 *
 * `requireAdmin()` only proves the visitor is an active admin; it says nothing
 * about *which* admin. The sidebar hides modules a role may not use
 * (navigation.ts → visibleModules), but hiding a link is not access control:
 * any active admin could still open the page by typing its URL. Server actions
 * and API routes were already gated per permission; this closes the same gap for
 * the pages that read the data.
 *
 * Behaviour:
 *   • not signed in / suspended / must change password / 2FA pending →
 *     unchanged (requireAdmin redirects, exactly as before);
 *   • signed in but missing `permission` → notFound() (HTTP 404). A 404 rather
 *     than a 403 so that an admin who lacks a module cannot probe which routes
 *     exist, and so no experimental Next.js flag (authInterrupts) is needed for
 *     a security control;
 *   • super admins and holders of the permission → returns the SessionUser.
 *
 * Server actions keep using `requirePermission` from ./guards (it throws, which
 * is the right behaviour for a mutation). Pages that are self-service for every
 * admin (change password, two-factor setup) deliberately keep `requireAdmin`.
 */
export async function requirePagePermission(permission: Permission): Promise<SessionUser> {
  const admin = await requireAdmin();
  if (!hasPermission(admin, permission)) notFound();
  return admin;
}
