/**
 * Slows down password guessing (kept in memory; resets when the server restarts).
 *  - 5 wrong passwords for one username from one IP within 15 minutes -> that pair waits 15 minutes
 *  - 200 wrong passwords from one IP (any usernames) within 15 minutes -> that IP waits 15 minutes
 *    (high on purpose: behind the Vite dev proxy or a reverse proxy every user shows the same IP,
 *    so a low IP-wide limit would lock everyone out; it only stops a script trying many usernames)
 * A successful sign-in clears the username's count. Successful sign-ins are never limited.
 */
const WINDOW_MS = 15 * 60_000;
// LOGIN_RATE_LIMIT only exists so repeated automated test runs are not locked out; leave it unset in production.
const PER_USER = Number(process.env.LOGIN_RATE_LIMIT) || 5;
const PER_IP = 200;

const failures = new Map(); // key -> { count, first, lockedUntil }
const pending = new Map(); // username key -> sign-ins still being checked (password check is slow)

function entry(key, now) {
  let e = failures.get(key);
  if (!e || (now - e.first > WINDOW_MS && !(e.lockedUntil > now))) {
    e = { count: 0, first: now, lockedUntil: 0 };
    failures.set(key, e);
  }
  return e;
}

const keys = (ip, username) => [`u:${ip}:${username}`, `ip:${ip}`];

/** Minutes left if this IP/username must wait, otherwise 0. */
export function lockedMinutes(ip, username, now = Date.now()) {
  let until = 0;
  for (const key of keys(ip, username)) {
    const e = failures.get(key);
    if (e && e.lockedUntil > now) until = Math.max(until, e.lockedUntil);
  }
  // Many guesses sent at once: the ones still being checked count too, so no more than the limit get through.
  if (!until) {
    const userKey = keys(ip, username)[0];
    const e = failures.get(userKey);
    const tried = (e && now - e.first <= WINDOW_MS ? e.count : 0) + (pending.get(userKey) || 0);
    if (tried >= PER_USER) return 1;
  }
  return until ? Math.ceil((until - now) / 60_000) : 0;
}

/** Marks a sign-in as being checked; call the returned function when the check is done. */
export function startAttempt(ip, username) {
  const userKey = keys(ip, username)[0];
  pending.set(userKey, (pending.get(userKey) || 0) + 1);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const left = (pending.get(userKey) || 1) - 1;
    if (left > 0) pending.set(userKey, left);
    else pending.delete(userKey);
  };
}

export function recordFailure(ip, username, now = Date.now()) {
  const [userKey, ipKey] = keys(ip, username);
  for (const [key, limit] of [[userKey, PER_USER], [ipKey, PER_IP]]) {
    const e = entry(key, now);
    e.count += 1;
    if (e.count >= limit) e.lockedUntil = now + WINDOW_MS;
  }
  if (failures.size > 10_000) {
    for (const [k, e] of failures) if (!(e.lockedUntil > now) && now - e.first > WINDOW_MS) failures.delete(k);
    // Still too many (a flood of different usernames): drop the oldest, never the IP-wide counts.
    for (const k of failures.keys()) {
      if (failures.size <= 10_000) break;
      if (k.startsWith('u:')) failures.delete(k);
    }
  }
}

export function recordSuccess(ip, username) {
  failures.delete(keys(ip, username)[0]);
}
