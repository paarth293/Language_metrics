import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { exchangeGoogleCode, resolveAppOrigin } from "@/lib/oauth";
import { signAccessToken, signRefreshToken, accessCookieOptions, refreshCookieOptions } from "@/lib/tokens";
import { revokeAllRefreshSessions, storeRefreshSession } from "@/lib/redis-session";
import { clientIp } from "@/lib/client-ip";
import { db } from "@/lib/db";
import type { Role } from "@/types";
import { requestLogger } from "@repo/logger";

/**
 * GET /api/auth/oauth/callback/google?code=xxx&state=yyy
 *
 * Handles the Google OAuth callback:
 *  1. Validates state (CSRF protection).
 *  2. Exchanges code for Google user profile.
 *  3. Finds or creates the user + OAuthAccount + Profile. Linking to an account
 *     whose email was never verified discards its password and sessions: they
 *     may have been set by someone who does not own the address.
 *  4. Issues httpOnly auth cookies.
 *  5. Redirects new users to /onboarding, returning users to their dashboard.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  // The host the user is on: the same one the flow started on and the one that holds the state cookie.
  const appOrigin = resolveAppOrigin(request.nextUrl.origin);
  const code = searchParams.get("code");
  const state = searchParams.get("state");
  const storedNonce = request.cookies.get("oauth_state")?.value;

  // 1. Validate state parameter (CSRF protection)
  if (!code || !state || !storedNonce) {
    return NextResponse.redirect(new URL("/login?error=oauth_missing", appOrigin));
  }

  const [nonce, role] = state.split(":");
  if (nonce !== storedNonce || !["student", "teacher"].includes(role ?? "")) {
    return NextResponse.redirect(new URL("/login?error=oauth_invalid_state", appOrigin));
  }

  // 2. Exchange code for Google user profile
  let googleUser: { sub: string; email: string; name: string; picture?: string };
  try {
    googleUser = await exchangeGoogleCode(code, appOrigin);
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : "";
    if (errMsg === "GOOGLE_EMAIL_NOT_VERIFIED") {
      requestLogger(request).warn("[OAuth] Google account email is not verified.");
      return NextResponse.redirect(new URL("/login?error=oauth_email_unverified", appOrigin));
    }
    requestLogger(request).error("[OAuth] Google code exchange failed", { error: err });
    return NextResponse.redirect(new URL("/login?error=oauth_exchange_failed", appOrigin));
  }

  const ip = clientIp(request);
  // Accounts are stored with lower-case addresses.
  const googleEmail = googleUser.email.toLowerCase().trim();
  let userId: string | null = null;
  // Declared as the full Role union (not just STUDENT|TEACHER): an existing
  // ADMIN account can also reach this callback via account linking below,
  // and userRole is later compared against "ADMIN" when deciding where to
  // redirect a returning user.
  let userRole: Role = role === "teacher" ? "TEACHER" : "STUDENT";
  let isNewUser = false;

  // 3. Find existing OAuth account
  const existingOAuth = await db.oAuthAccount.findUnique({
    where: {
      provider_providerAccountId: {
        provider: "google",
        providerAccountId: googleUser.sub,
      },
    },
    include: {
      user: {
        select: {
          role: true,
          studentProfile: { select: { onboardingComplete: true } },
          teacherProfile: { select: { onboardingComplete: true } },
        },
      },
    },
  });

  if (existingOAuth) {
    // Returning user — check if they completed onboarding
    userId = existingOAuth.userId;
    userRole = existingOAuth.user.role as typeof userRole;
    const profile =
      userRole === "STUDENT"
        ? existingOAuth.user.studentProfile
        : existingOAuth.user.teacherProfile;
    isNewUser = !profile?.onboardingComplete;
  } else {
    // Check if a user exists with this email (account linking)
    const existingUser = await db.user.findUnique({
      where: { email: googleEmail },
      select: {
        id: true,
        role: true,
        emailVerified: true,
        studentProfile: { select: { onboardingComplete: true } },
        teacherProfile: { select: { onboardingComplete: true } },
      },
    });

    if (existingUser) {
      // Role conflict: same email but user signed up under a different role
      // Example: signed up as STUDENT, now trying OAuth as TEACHER
      if (existingUser.role !== (role === "teacher" ? "TEACHER" : "STUDENT")) {
        const existingRoleLabel = existingUser.role.toLowerCase();
        return NextResponse.redirect(
          new URL(
            `/login?error=oauth_role_conflict&existing_role=${existingRoleLabel}`,
            appOrigin
          )
        );
      }

      // Link the OAuth account to the existing user and mark email verified since Google verified it
      userId = existingUser.id;
      userRole = existingUser.role as typeof userRole;

      // Nobody has proved they own this address until now, so whoever set the
      // password on it may be someone else (pre-registration hijacking). End
      // their sessions first: if that fails, nothing has been linked yet.
      const unproven = !existingUser.emailVerified;
      if (unproven) await revokeAllRefreshSessions(existingUser.id);

      // One nested write: the link and the credential reset succeed together.
      await db.user.update({
        where: { id: existingUser.id },
        data: {
          emailVerified: true,
          oauthAccounts: {
            create: { provider: "google", providerAccountId: googleUser.sub },
          },
          ...(unproven && {
            passwordHash: null,
            passwordResetToken: null,
            passwordResetExpiry: null,
            emailVerificationToken: null,
            emailVerificationTokenPrefix: null,
            emailVerificationExpiry: null,
            verificationCodes: { deleteMany: {} },
          }),
        },
      });
      // Update avatar if not already set
      if (googleUser.picture) {
        if (userRole === "STUDENT") {
          await db.studentProfile.update({
            where: { userId: existingUser.id },
            data: { avatarUrl: googleUser.picture },
          });
        } else {
          await db.teacherProfile.update({
            where: { userId: existingUser.id },
            data: { avatarUrl: googleUser.picture },
          });
        }
      }
      const profile =
        userRole === "STUDENT" ? existingUser.studentProfile : existingUser.teacherProfile;
      isNewUser = !profile?.onboardingComplete;
    } else {
      // Brand new user — create account + placeholder profile
      const newUserId = crypto.randomUUID();
      const newRole = role === "teacher" ? "TEACHER" : "STUDENT";

      if (newRole === "STUDENT") {
        await db.user.create({
          data: {
            id: newUserId,
            email: googleEmail,
            role: "STUDENT",
            emailVerified: true, // Google already verified the email
            studentProfile: {
              create: {
                name: googleUser.name,
                avatarUrl: googleUser.picture,
                languageToLearn: "", // Will be set during onboarding
                proficiencyLevel: "BEGINNER",
                onboardingComplete: false,
              },
            },
            oauthAccounts: {
              create: {
                provider: "google",
                providerAccountId: googleUser.sub,
              },
            },
          },
        });
      } else {
        await db.user.create({
          data: {
            id: newUserId,
            email: googleEmail,
            role: "TEACHER",
            emailVerified: true,
            teacherProfile: {
              create: {
                name: googleUser.name,
                avatarUrl: googleUser.picture,
                status: "PENDING",
                experienceLevel: "FRESHER",
                language: "", // Will be set during onboarding
                onboardingComplete: false,
              },
            },
            oauthAccounts: {
              create: {
                provider: "google",
                providerAccountId: googleUser.sub,
              },
            },
          },
        });
      }
      userId = newUserId;
      userRole = newRole;
      isNewUser = true;
    }
  }

  if (!userId) {
    return NextResponse.redirect(new URL("/login?error=oauth_user_error", appOrigin));
  }

  // 4. Issue auth cookies
  const sessionId = crypto.randomUUID();
  const [accessToken, refreshToken] = await Promise.all([
    signAccessToken(userId, userRole, true), // Google email is always verified
    signRefreshToken(userId, sessionId),
  ]);

  await storeRefreshSession(userId, sessionId, {
    ip,
    ua: request.headers.get("user-agent") ?? undefined,
  });

  // 5. Redirect: new users → onboarding, returning users → dashboard
  let destination: string;
  if (isNewUser) {
    destination = "/onboarding";
  } else {
    // Returning user: send to role‑specific dashboard
    if (userRole === "STUDENT") {
      destination = "/student/dashboard";
    } else if (userRole === "TEACHER") {
      destination = "/teacher/dashboard";
    } else if (userRole === "ADMIN") {
      const adminUrl = process.env.NEXT_PUBLIC_ADMIN_URL || (process.env.NODE_ENV === "production" ? "https://language-metrics-admin-panel.vercel.app" : "http://localhost:3003");
      destination = new URL("/", adminUrl).href;
    } else {
      destination = "/coming-soon"; // fallback
    }
  }

  const redirectResponse = NextResponse.redirect(new URL(destination, appOrigin));
  redirectResponse.cookies.set("lm_teacher_access_token", accessToken, accessCookieOptions);
  redirectResponse.cookies.set("lm_teacher_refresh_token", refreshToken, refreshCookieOptions);
  // Clear the OAuth state nonce
  redirectResponse.cookies.set("oauth_state", "", { maxAge: 0, path: "/" });

  return redirectResponse;
}
