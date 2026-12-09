import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/**
 * False in server HTML and during hydration, true once React has taken over
 * the page in the browser.
 *
 * Forms use it to keep their submit button disabled until then. Before
 * hydration the form's onSubmit is not attached, so Enter or a click makes the
 * browser submit it natively: a GET to the same URL with an empty query
 * ("/login?"), which reloads the page and starts the wait for hydration again.
 * In `next dev`, where a page can take many seconds to hydrate, that loop
 * keeps a visitor from ever reaching the form. A disabled default button also
 * stops the Enter-key (implicit) submission, not just clicks.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(subscribe, () => true, () => false);
}
