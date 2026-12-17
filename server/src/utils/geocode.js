/**
 * Finds a place in India on the map (OpenStreetMap Nominatim, free, no key) so a location added from the
 * requirement form gets a map position and its distance can be estimated like the listed cities.
 *
 *   geocodePlace('Oragadam, Kanchipuram') -> { latitude, longitude, state, label } | null (not found)
 *
 * Only the place name is sent. Nominatim's usage policy asks for at most one request a second and an
 * identifying User-Agent, so requests are spaced out and results are kept in memory for the day.
 * Throws AppError 503 when the map service can't be reached.
 */
import { logger } from './logger.js';
import { AppError } from './AppError.js';

const URL_BASE = process.env.GEOCODE_URL || 'https://nominatim.openstreetmap.org/search';
const USER_AGENT = 'ClaritasTransport/1.0 (transport management)';
const CACHE_MS = 24 * 60 * 60 * 1000;

const cache = new Map(); // lower-case name -> { at, value }
let queue = Promise.resolve();
let lastCall = 0;

/** One request at a time, at least 1.1 s apart (Nominatim allows 1 a second). */
function throttled(fn) {
  const run = queue.then(async () => {
    const wait = lastCall + 1100 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastCall = Date.now();
    return fn();
  });
  queue = run.catch(() => {});
  // Don't wait forever behind a long queue: give up after 20 s (the queued lookup still runs, and
  // geocodePlace caches its result inside fn, so a retry finds it).
  let timer;
  const giveUp = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new AppError('The map service is busy. Try again in a minute.', 503)), 20000);
    timer.unref?.();
  });
  return Promise.race([run, giveUp]).finally(() => clearTimeout(timer));
}

export async function geocodePlace(name) {
  const key = String(name || '').trim().toLowerCase();
  if (!key) return null;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;

  const params = new URLSearchParams({ q: String(name).trim(), format: 'json', limit: '1', countrycodes: 'in', addressdetails: '1' });
  try {
    return await throttled(async () => {
      const res = await fetch(`${URL_BASE}?${params}`, {
        headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'en' },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const value = toPlace(await res.json(), name);
      cache.set(key, { at: Date.now(), value }); // cached even when the caller already gave up waiting
      return value;
    });
  } catch (error) {
    logger.warn(`[geocode] "${name}": ${error.message}`);
    if (error instanceof AppError) throw error; // "busy" (queue timeout)
    throw new AppError('The map service could not be reached to find this location. Try again in a moment.', 503);
  }
}

function toPlace(rows, name) {
  const top = Array.isArray(rows) ? rows[0] : null;
  const value = top
    ? {
        latitude: Number(Number(top.lat).toFixed(6)),
        longitude: Number(Number(top.lon).toFixed(6)),
        state: top.address?.state || null,
        // short, readable: "Oragadam, Ambattur, Chennai, Tamil Nadu"
        label: String(top.display_name || name)
          .split(',')
          .map((s) => s.trim())
          .filter((s) => s && !/^\d{6}$/.test(s) && s !== 'India')
          .slice(0, 4)
          .join(', '),
      }
    : null;
  return value;
}
