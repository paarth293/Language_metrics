/**
 * Password hashing, one at a time.
 *
 * bcryptjs runs on the JavaScript thread, yielding about every 100 ms. When 100
 * sign-ups hash at once, every turn of the event loop works through all 100
 * before anything else runs, and unrelated requests (a dashboard load) stall
 * for many seconds. Running them one after another costs the same CPU and
 * leaves the thread free between hashes.
 *
 * The cost factor and hash format are unchanged.
 */
import bcrypt from "bcryptjs";

export const PASSWORD_COST = 10;

let tail: Promise<unknown> = Promise.resolve();

function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const result = tail.then(work);
  tail = result.catch(() => {}); // one failure must not block the queue
  return result;
}

export function hashPassword(password: string): Promise<string> {
  return inTurn(() => bcrypt.hash(password, PASSWORD_COST));
}

export function verifyPassword(password: string, hash: string): Promise<boolean> {
  return inTurn(() => bcrypt.compare(password, hash));
}
