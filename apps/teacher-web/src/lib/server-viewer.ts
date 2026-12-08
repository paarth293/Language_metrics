import { cookies } from "next/headers";
import { ACCESS_COOKIE, verifyAccessToken } from "@/lib/tokens";
import type { Role } from "@/types";

export interface ServerViewer {
  userId: string;
  role: Role;
}

/**
 * Who is looking at this page, read from the signed access token rather than
 * from request headers a client could set. The proxy has already sent guests
 * away from protected pages; this is for server components that need the role
 * to choose a destination, and it returns null instead of guessing.
 */
export async function getServerViewer(): Promise<ServerViewer | null> {
  const token = (await cookies()).get(ACCESS_COOKIE)?.value;
  if (!token) return null;
  const payload = await verifyAccessToken(token);
  if (!payload?.sub) return null;
  return { userId: payload.sub, role: payload.role };
}
