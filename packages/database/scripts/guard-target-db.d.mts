export function hostOf(url: unknown): string | null;
export function checkTarget(input: {
  databaseUrl?: string | null;
  directUrl?: string | null;
  confirmHost?: string | null;
}): { ok: true } | { ok: false; host: string | null; reason: string };
export function assertSafeTarget(scriptName: string): void;
