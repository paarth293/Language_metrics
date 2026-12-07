import { AuthLayout } from "@/components/layout/AuthLayout";

/** Shown in place of a login form while a signed-in visitor is being sent on. */
export function SignedInRedirect() {
  return (
    <AuthLayout>
      <div className="flex flex-col items-center justify-center py-16 gap-4" role="status">
        <div className="w-10 h-10 rounded-full border-2 border-border border-t-brand animate-spin" />
        <p className="text-text-muted text-sm">You&apos;re already signed in. Taking you to your account…</p>
      </div>
    </AuthLayout>
  );
}
