/**
 * Slows down password guessing (kept in memory; resets when the server restarts).
 *  - 5 wrong passwords for one username from one IP within 15 minutes -> that pair waits 15 minutes
 *  - 200 wrong passwords from one IP (any usernames) within 15 minutes -> that IP waits 15 minutes
 *    (high on purpose: behind the Vite dev proxy or a reverse proxy every user shows the same IP,
 *    so a low IP-wide limit would lock everyone out; it only stops a script trying many usernames)
 * A successful sign-in clears the username's count. Successful sign-ins are never limited.
 */
const WINDOW_MS = 15 * 60_000;
const PER_USER = 5;
const PER_IP = 200;

const failures = new Map(); // key -> { count, first, lockedUntil }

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
  return until ? Math.ceil((until - now) / 60_000) : 0;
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
  }
}

export function recordSuccess(ip, username) {
  failures.delete(keys(ip, username)[0]);
}
