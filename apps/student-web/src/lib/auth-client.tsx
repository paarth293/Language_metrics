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
import type { Role } from "@/types";

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  emailVerified: boolean;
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

/** Longer than the server needs on a bad day (Redis calls are bounded to ~2 s each). */
const LOGIN_TIMEOUT_MS = 20_000;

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

  // fetchWithRefresh announces only when the refresh token itself was rejected.
  // An outage (503) is never announced, so it cannot sign anyone out.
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
      // AbortController + setTimeout rather than AbortSignal.timeout(), which
      // older Safari (iOS 15 and earlier) does not have.
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), LOGIN_TIMEOUT_MS);
      try {
        const res = await fetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password, role }),
          credentials: "include",
          // A hung server must not leave the spinner running for ever.
          signal: controller.signal,
        });

        let data: { user?: AuthUser; message?: string } = {};
        try {
          data = (await res.json()) as { user?: AuthUser; message?: string };
        } catch {
          // Response body wasn't valid JSON
        }

        if (!res.ok) {
          if (data.message === "UNVERIFIED_EMAIL") {
            return { success: false, message: "Please verify your email first: open the link we sent to your inbox, then sign in." };
          }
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

        // A 200 without a user used to report success and redirect nowhere,
        // leaving the student on the login page with no message.
        if (!data.user) {
          return { success: false, message: "Something went wrong on our end. Please try again." };
        }
        setUser(data.user);
        setAuthError(null);
        setCacheOwner(data.user.id);
        // Redirect based on role
        if (data.user.role === "STUDENT") router.push("/dashboard");
        else if (data.user.role === "TEACHER") router.replace("/login");
        else if (data.user.role === "ADMIN") router.replace("/login");

        return { success: true };
      } catch (err) {
        if (controller.signal.aborted) {
          return { success: false, message: "Signing in is taking too long. Please try again in a moment." };
        }
        console.error("Login fetch error:", err);
        return { success: false, message: "Network error. Please check your connection and try again." };
      } finally {
        clearTimeout(timer);
      }
    },
    [router]
  );

  const logout = useCallback(async () => {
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
export default AuthContext;
