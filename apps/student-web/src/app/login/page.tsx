"use client";

import React, { useState } from "react";
import Link from "next/link";
import { GraduationCap, ArrowRight } from "lucide-react";
import { PasswordInput } from "@repo/ui/PasswordInput";
import { Button } from "@repo/ui/Button";
import { InlineError } from "@repo/student-portal";
import { useAuth } from "@/lib/auth-client";
import { useHydrated } from "@/lib/use-hydrated";

export default function StudentLoginPage() {
  const { login } = useAuth();
  const hydrated = useHydrated();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsLoading(true);

    const outcome = await login(email, password, "STUDENT");
    if (!outcome.success) {
      setError(outcome.message ?? "Login failed.");
    }
    setIsLoading(false);
  };

  const fieldClass =
    "h-11 w-full rounded-lg border border-border bg-surface-inset px-3.5 text-[14px] text-text placeholder:text-text-muted transition-colors focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/35";

  return (
    <div className="flex min-h-screen items-center justify-center bg-bg px-4 py-10">
      <main className="w-full max-w-md">
        {/* Logo */}
        <div className="mb-7 text-center">
          <div className="mb-4 inline-flex h-14 w-14 items-center justify-center rounded-xl bg-brand/10 text-brand">
            <GraduationCap className="h-7 w-7" aria-hidden />
          </div>
          <h1 className="lm-page-title mb-1.5">Welcome back</h1>
          <p className="text-[14px] text-text-muted">Sign in to continue your learning journey</p>
        </div>

        {/* Form */}
        <div className="rounded-xl border border-border bg-surface p-6 shadow-level-1 sm:p-8">
          {error && <InlineError className="mb-4">{error}</InlineError>}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="login-email" className="mb-1.5 block text-[13px] font-semibold text-text">
                Email address
              </label>
              <input
                id="login-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Enter your email"
                className={fieldClass}
              />
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label htmlFor="login-password" className="text-[13px] font-semibold text-text">
                  Password
                </label>
                <Link
                  href="/forgot-password"
                  className="inline-flex min-h-6 items-center rounded-sm text-[13px] font-semibold text-brand underline-offset-2 hover:underline focus-ring"
                >
                  Forgot password?
                </Link>
              </div>
              <PasswordInput
                id="login-password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className={`${fieldClass} pr-12`}
              />
            </div>

            <Button type="submit" variant="gold" size="lg" isLoading={isLoading} disabled={!hydrated} className="w-full">
              {!isLoading && (
                <>
                  Sign in as Student
                  <ArrowRight className="h-4 w-4" aria-hidden />
                </>
              )}
              {isLoading && "Signing in…"}
            </Button>
          </form>
        </div>

        <p className="mt-6 text-center text-[14px] text-text-muted">
          Don&apos;t have an account?{" "}
          <Link href="/" className="inline-flex min-h-6 items-center rounded-sm font-semibold text-brand underline-offset-2 hover:underline focus-ring">
            Sign up as Student
          </Link>
        </p>
      </main>
    </div>
  );
}
