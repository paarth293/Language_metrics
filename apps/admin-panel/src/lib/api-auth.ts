import { NextResponse } from "next/server";
import { db, withDbRetry, isTransientDbError } from "@repo/database";
import { readSession } from "./session";
import { permissionsForRole } from "./permissions";
import { hasPermission, type SessionUser } from "./rbac";
import type { Permission } from "./permissions";
import { TWO_FACTOR_REQUIRED_MESSAGE, twoFactorRequired, usesEmailTwoFactor } from "./two-factor";

export type ApiAuth =
  | { ok: true; admin: SessionUser }
  | { ok: false; response: NextResponse };

/**
 * Guards an API route. Verifies the session JWT (signature + expiry), then
 * reloads the admin from the DB so status/role changes are effective
 * immediately, and checks an optional permission.
 */
export async function requireApiAdmin(
  request: Request,
  permission?: Permission
): Promise<ApiAuth> {
  const session = await readSession();
  if (!session) {
    return { ok: false, response: NextResponse.json({ message: "Unauthorized" }, { status: 401 }) };
  }

  let admin: {
    userId: string;
    name: string;
    email: string;
    roleKey: string;
    isSuperAdmin: boolean;
    permissions: string[];
    status: string;
    user: { totpEnabled: boolean } | null;
  } | null = null;

  try {
    admin = await withDbRetry(() =>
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
          user: { select: { totpEnabled: true } },
        },
      })
    );
  } catch (error) {
    if (isTransientDbError(error)) {
      return {
        ok: false,
        response: NextResponse.json(
          { message: "Service temporarily unavailable." },
          { status: 503, headers: { "Retry-After": "3" } }
        ),
      };
    }
    throw error;
  }

  if (!admin || admin.status !== "ACTIVE") {
    return { ok: false, response: NextResponse.json({ message: "Unauthorized" }, { status: 401 }) };
  }

  // Mandatory 2FA (lib/two-factor.ts): a password-only session can do nothing here.
  if (twoFactorRequired() && !admin.user?.totpEnabled && !usesEmailTwoFactor(admin.email)) {
    return {
      ok: false,
      response: NextResponse.json({ message: TWO_FACTOR_REQUIRED_MESSAGE, code: "2FA_SETUP_REQUIRED" }, { status: 403 }),
    };
  }

  const user: SessionUser = {
    id: admin.userId,
    email: admin.email,
    name: admin.name,
    roleKey: admin.roleKey,
    isSuperAdmin: admin.isSuperAdmin,
    permissions: permissionsForRole(admin.roleKey, admin.permissions),
  };

  if (permission && !hasPermission(user, permission)) {
    return { ok: false, response: NextResponse.json({ message: "Forbidden" }, { status: 403 }) };
  }

  return { ok: true, admin: user };
}
