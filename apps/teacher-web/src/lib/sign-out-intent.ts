/**
 * Remembers that the person chose to sign out.
 *
 * Signing out empties the auth state, which the app shell reads as "the
 * session vanished" and answers with a redirect to the login page carrying the
 * notice "Your session expired". That redirect also raced the one logout()
 * makes itself, so a deliberate sign-out could land on a login page apologising
 * for an expiry that never happened. The shell checks this flag and leaves the
 * navigation to logout().
 *
 * Lives in its own module so tests that stub @/lib/auth-client are unaffected.
 */
let intentional = false;

export function markSignOutIntent() {
  intentional = true;
}

export function clearSignOutIntent() {
  intentional = false;
}

export function isSignOutIntentional() {
  return intentional;
}
