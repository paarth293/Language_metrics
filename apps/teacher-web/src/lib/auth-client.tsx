"use client";

/**
 * auth-client.tsx — Cookie-based Auth Context
 *
 * The client NEVER holds the JWT token. All tokens live in httpOnly cookies.
 * The user object is kept in React state (in-memory only).
 *
 * On mount: calls /api/auth/me to hydrate from the server-side cookie.
 * On login: calls /api/auth/login, gets user from JSON response, stores in state.
 * On logout: calls /api/auth/logout (server revokes session + clears cookies).
 * On refresh needed: the middleware and /api/auth/me handle it transparently.
 */

import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
  useCallback,
  useMemo,
  ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { clearCache, setCacheOwner } from "@repo/ui/resource-cache";
import { registerResourceFetch } from "@repo/ui/useResource";
import { fetchWithRefresh, SESSION_EXPIRED_EVENT } from "@/lib/fetch-with-refresh";
import { postLoginPath } from "@/lib/auth-routes";
import { clearSignOutIntent, markSignOutIntent } from "@/lib/sign-out-intent";
import type { Role } from "@/types";

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  emailVerified: boolean;
  /** True for student/teacher accounts created before DOB was collected. */
  needsDateOfBirth?: boolean;
  /** Reported by /api/auth/me from the profile row. */
  onboardingComplete?: boolean;
  /** Role-specific profile fields from /api/auth/me; only the review status is read client-side. */
  profile?: { status?: string };
}

interface AuthContextType {
  user: AuthUser | null;
  isLoading: boolean;
  authError: string | null;
  login: (email: string, password: string, role?: Role) => Promise<{ success: boolean; message?: string }>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  isLoading: true,
  authError: null,
  login: async () => ({ success: false }),
  logout: async () => {},
  refreshUser: async () => {},
});

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const router = useRouter();

  // Register synchronously in the layout commit phase (before child passive
  // effects run) without mutating module state during render or SSR.
  // Ownership-scoped cleanup restores any previous registration or falls back
  // to native fetch when the final provider unmounts.
  useIsomorphicLayoutEffect(() => {
    return registerResourceFetch(fetchWithRefresh);
  }, []);

  // Hydrate user state from the server cookie on mount
  const refreshUser = useCallback(async () => {
    try {
      const res = await fetchWithRefresh("/api/auth/me", { credentials: "include" });
      if (res.ok) {
        const data = (await res.json()) as { user: AuthUser | null };
        setUser(data.user);
        setAuthError(null);
        // Scope the client data cache to this identity. Any change — a
        // different account, or none — wipes it, so cached pages can never
        // show one user's data to another.
        setCacheOwner(data.user?.id ?? null);
      } else if (res.status === 401 || res.status === 403) {
        setUser(null);
        setAuthError(null);
        setCacheOwner(null);
      } else {
        setAuthError("Unable to reach the server right now. Please try again.");
      }
    } catch {
      setAuthError("Network connection lost. Please check your connection and try again.");
    }
  }, []);

  useEffect(() => {
    const init = async () => {
      await refreshUser();
      setIsLoading(false);
    };
    init();
  }, [refreshUser]);

  // fetchWithRefresh announces when the refresh token itself was rejected.
  // Drop the signed-in state so the app shell sends the visitor to login,
  // instead of leaving them on a page whose requests can no longer succeed.
  useEffect(() => {
    const onSessionExpired = () => {
      setUser(null);
      setAuthError(null);
      setCacheOwner(null);
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, onSessionExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onSessionExpired);
  }, []);

  const login = useCallback(
    async (
      email: string,
      password: string,
      role?: Role
    ): Promise<{ success: boolean; message?: string }> => {
      try {
        const res = await fetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password, role }),
          credentials: "include",
        });

        let data: { user?: AuthUser; message?: string } = {};
        try {
          data = (await res.json()) as { user?: AuthUser; message?: string };
        } catch {
          // Response body wasn't valid JSON
        }

        if (!res.ok) {
          // If the server returned a JSON message, use it
          if (data.message) {
            return { success: false, message: data.message };
          }
          // Provide specific messages for common HTTP status codes
          if (res.status === 503 || res.status === 502) {
            return { success: false, message: "The server is temporarily unavailable. Please try again in a moment." };
          }
          if (res.status === 429) {
            return { success: false, message: "Too many login attempts. Please wait and try again." };
          }
          if (res.status === 500) {
            return { success: false, message: "Something went wrong on our end. Please try again." };
          }
          return { success: false, message: `Login failed (error ${res.status}). Please try again.` };
        }

        if (data.user) {
          // Teachers and students are not navigated here: every login page runs
          // useRedirectIfSignedIn, which sends the now-signed-in user to the
          // page they asked for (or their dashboard) from this one place.
          // The login route only issues a session to a verified account, but
          // its response body does not repeat that, so state it here.
          setUser({ ...data.user, emailVerified: true });
          clearSignOutIntent();
          setAuthError(null);
          setCacheOwner(data.user.id);
          if (data.user.role === "ADMIN") {
            const adminUrl =
              process.env.NEXT_PUBLIC_ADMIN_URL ||
              (process.env.NODE_ENV === "production"
                ? "https://language-metrics-admin-panel.vercel.app"
                : "http://localhost:3003");
            // admin-panel is a separate app (different origin/port), so this
            // needs a full navigation; router.replace only routes inside this app.
            window.location.assign(new URL("/", adminUrl).href);
          }
        }

        return { success: true };
      } catch (err) {
        console.error("Login fetch error:", err);
        return { success: false, message: "Network error. Please check your connection and try again." };
      }
    },
    []
  );

  const logout = useCallback(async () => {
    markSignOutIntent();
    try {
      await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "include",
      });
    } catch {
      // Best-effort — even if the request fails, clear client state
    }
    setUser(null);
    setAuthError(null);
    // Drop every cached response before the redirect, so nothing protected
    // is left in memory for the login screen or the next account.
    setCacheOwner(null);
    clearCache();
    router.push("/");
  }, [router]);

  const contextValue = useMemo<AuthContextType>(
    () => ({ user, isLoading, authError, login, logout, refreshUser }),
    [user, isLoading, authError, login, logout, refreshUser]
  );

  return (
    <AuthContext.Provider value={contextValue}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);

/**
 * For login pages: once a session is confirmed (by /api/auth/me on arrival, or
 * by a login that just succeeded), leave for the page the visitor originally
 * asked for via `?next=` — validated against their role — or their dashboard.
 * Returns true while that navigation is under way so the page can hide its form.
 */
export function useRedirectIfSignedIn(): boolean {
  const { user, isLoading } = useAuth();
  const router = useRouter();

  // Only a verified teacher or student is sent on. An unverified account has to
  // go through email verification (the protected pages would only bounce it
  // back), and admins live in a separate app that a plain visit to a login
  // page must not navigate into — login() does that for an explicit sign-in.
  const redirecting = !isLoading && !!user && user.emailVerified && user.role !== "ADMIN";

  useEffect(() => {
    if (!redirecting || !user) return;
    const next = new URLSearchParams(window.location.search).get("next");
    router.replace(postLoginPath(user.role, next));
  }, [redirecting, user, router]);

  return redirecting;
}

export default AuthContext;
