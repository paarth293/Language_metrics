import { cache } from "react";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { db, withDbRetry } from "@repo/database";
import { readSession } from "./session";
import { permissionsForRole } from "./permissions";
import type { SessionUser } from "./rbac";
import { TWO_FACTOR_SETUP_PATH, isTwoFactorSetupPath, twoFactorRequired, usesEmailTwoFactor } from "./two-factor";

/**
 * Server-side gate used by the dashboard layout and every protected page.
 * Reads the session cookie, verifies its signature, reloads the admin from the
 * DB (so suspensions/role changes take effect immediately), and redirects to
 * /login on any failure. Never trusts the cookie alone.
 * 
 * Wrapped in React.cache() so multiple calls in the same server request
 * only hit the database once.
 */
export const requireAdmin = cache(async (): Promise<SessionUser> => {
  const session = await readSession();
  if (!session) redirect("/login");

  const admin = await withDbRetry(() =>
    db.adminUser.findUnique({
      where: { userId: session.sub },
      select: {
        userId: true,
        name: true,
        email: true,
        roleKey: true,
        isSuperAdmin: true,
        permissions: true,
        status: true,
        mustChangePassword: true,
        user: { select: { totpEnabled: true } },
      },
    })
  );

  if (!admin || admin.status !== "ACTIVE") redirect("/login");

  // Force password change if the flag is set (except on the change-password page itself)
  const h = await headers();
  const pathname = h.get("x-pathname") ?? "";
  if (admin.mustChangePassword && !pathname.includes("/settings/change-password")) {
    redirect("/settings/change-password");
  }

  // Then two-factor setup, which is mandatory (lib/two-factor.ts).
  if (
    twoFactorRequired() &&
    !admin.user?.totpEnabled &&
    !usesEmailTwoFactor(admin.email) &&
    !admin.mustChangePassword &&
    !isTwoFactorSetupPath(pathname)
  ) {
    redirect(TWO_FACTOR_SETUP_PATH);
  }

  return {
    id: admin.userId,
    email: admin.email,
    name: admin.name,
    roleKey: admin.roleKey,
    isSuperAdmin: admin.isSuperAdmin,
    permissions: permissionsForRole(admin.roleKey, admin.permissions),
  };
});

export async function requirePermission(permission: import("./permissions").Permission): Promise<SessionUser> {
  const admin = await requireAdmin();
  if (!admin.isSuperAdmin && !admin.permissions.includes(permission)) {
    throw new Error(`Forbidden: Missing required permission ${permission}`);
  }
  return admin;
}
