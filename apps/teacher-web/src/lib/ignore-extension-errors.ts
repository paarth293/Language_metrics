/**
 * Browser extensions run scripts inside our pages, and when one throws (MetaMask
 * failing to connect, for instance) the browser reports it as if it were ours:
 * it opens the Next.js error overlay in development and counts as noise in error
 * tracking. Drop those, and only those.
 */
const EXTENSION_URL = /\b(?:chrome|moz|safari-web)-extension:\/\//;
const PAGE_URL = /\bhttps?:\/\//;

/** True only when the stack points into an extension and nowhere into a web page. */
export function isExtensionError(error: unknown, filename = ""): boolean {
  const stack = typeof (error as { stack?: unknown } | null)?.stack === "string" ? (error as Error).stack! : "";
  const frames = stack.split("\n").filter((line) => EXTENSION_URL.test(line) || PAGE_URL.test(line));
  if (frames.length > 0) return frames.every((line) => EXTENSION_URL.test(line));
  return EXTENSION_URL.test(filename);
}

export function ignoreExtensionErrors(target: Window): void {
  const swallow = (event: Event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  // Capture phase: runs before the listeners Next.js and Sentry add.
  target.addEventListener("error", (event) => { if (isExtensionError(event.error, event.filename)) swallow(event); }, true);
  target.addEventListener("unhandledrejection", (event) => { if (isExtensionError(event.reason)) swallow(event); }, true);
}
