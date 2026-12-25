/**
 * Plivo (https://plivo.com/docs/voice): places calls, turns text into speech and checks that a webhook really came
 * from Plivo. The keys are PLIVO_AUTH_ID, PLIVO_AUTH_TOKEN, PLIVO_FROM_NUMBER and VOICE_PUBLIC_URL in server/.env.
 *
 * Plivo's own <Speak> has no Tamil or Telugu, so every sentence is made with its text-to-speech API before the call is
 * placed, kept in memory, and played with <Play>. The language question and repeated loads are only made once.
 */
import crypto from 'node:crypto';

const RING_SECONDS = 40;
const MAX_CALL_SECONDS = 240;
const KEY_WAIT_SECONDS = 6;
const SAMPLE_RATE = 8000; // phone quality
const MAX_CLIPS = 100; // about 30 MB

const VOICES = {
  ta: { id: 'wDPugzmr5HSlFv9MaXk0', language: 'ta' }, // Nandhini
  te: { id: 'v2jq1LG20JPbAVrlTWmZ', language: 'te' }, // Abhiram
  en: { id: 'H25SvwivznBqsIx1R7hX', language: 'en-IN' }, // Nisha
};

/** Read on every use, so tests can change them. */
export function plivoConfig() {
  const v = (name) => String(process.env[name] || '').trim();
  return {
    authId: v('PLIVO_AUTH_ID'),
    authToken: v('PLIVO_AUTH_TOKEN'),
    from: v('PLIVO_FROM_NUMBER').replace(/\D/g, ''),
    publicUrl: v('VOICE_PUBLIC_URL').replace(/\/+$/, ''),
    apiUrl: v('PLIVO_API_URL') || 'https://api.plivo.com', // only the tests change this
  };
}

/** The settings that are missing or wrong, by name. */
export function missingPlivoKeys() {
  const c = plivoConfig();
  return [
    !c.authId && 'PLIVO_AUTH_ID',
    !c.authToken && 'PLIVO_AUTH_TOKEN',
    !c.from && 'PLIVO_FROM_NUMBER',
    !/^https:\/\/[^/]+$/.test(c.publicUrl) && 'VOICE_PUBLIC_URL (https://... of this API, without a path)',
  ].filter(Boolean);
}

async function post(path, body, timeoutMs) {
  const { authId, authToken, apiUrl } = plivoConfig();
  let response;
  try {
    response = await fetch(`${apiUrl}/v1/Account/${authId}/${path}/`, {
      method: 'POST',
      headers: { Authorization: `Basic ${Buffer.from(`${authId}:${authToken}`).toString('base64')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new Error(`Could not reach Plivo: ${error.message}`, { cause: error });
  }
  if (response.ok) return response;
  const text = await response.text().catch(() => '');
  let reason = text;
  try {
    const { error, message } = JSON.parse(text);
    reason = typeof error === 'string' ? error : error?.message || message || text;
  } catch {
    // not JSON: Plivo answers some India rules in plain text
  }
  throw new Error(`Plivo: ${reason || `HTTP ${response.status}`}`.slice(0, 280));
}

/* ------------------------------------------------------------------ speech */

const clips = new Map(); // key -> Promise of a WAV file; the oldest are dropped first

const clipKey = ({ lang, text }) => crypto.createHash('sha256').update(`${VOICES[lang].id}|${text}`).digest('hex');

/** 16-bit mono sound with a WAV header. */
function wav(pcm) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(SAMPLE_RATE, 24);
  h.writeUInt32LE(SAMPLE_RATE * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

async function speak({ lang, text }) {
  const { id, language } = VOICES[lang];
  const response = await post(
    'TTS',
    { voice_id: id, text, language, output_format: { container: 'raw', encoding: 'pcm_s16le', sample_rate: SAMPLE_RATE } },
    20000
  );
  const pcm = Buffer.from(await response.arrayBuffer());
  if (!pcm.length) throw new Error('Plivo returned no speech');
  return wav(pcm);
}

/** Makes the speech for every part that isn't made yet. Throws when one fails. */
export async function prepareSpeech(parts) {
  await Promise.all(
    parts.map((part) => {
      const key = clipKey(part);
      const known = clips.get(key);
      clips.delete(key); // used again: now the newest
      const clip = known || speak(part);
      clips.set(key, clip);
      if (!known) clip.catch(() => clips.get(key) === clip && clips.delete(key)); // tried again next time
      while (clips.size > MAX_CLIPS) clips.delete(clips.keys().next().value);
      return clip;
    })
  );
}

/** The WAV file Plivo asks for while playing, or null. */
export const speechFile = async (key) => (await clips.get(key)?.catch(() => null)) || null;

/* ------------------------------------------------------------------ calls */

/** `to` is a 10-digit Indian mobile number; `path` is what follows /api/voice/plivo/answer and /hangup. */
export async function dial({ to, path }) {
  const { from, publicUrl } = plivoConfig();
  const response = await post(
    'Call',
    {
      from,
      to: `91${to}`,
      answer_url: `${publicUrl}/api/voice/plivo/answer/${path}`,
      answer_method: 'POST',
      hangup_url: `${publicUrl}/api/voice/plivo/hangup/${path}`,
      hangup_method: 'POST',
      ring_timeout: RING_SECONDS,
      time_limit: MAX_CALL_SECONDS,
    },
    15000
  );
  const body = await response.json().catch(() => ({}));
  const id = Array.isArray(body.request_uuid) ? body.request_uuid[0] : body.request_uuid;
  if (!id) throw new Error('Plivo did not return a call id');
  return { id };
}

const xml = (inner) => `<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>`;
export const hangupXml = () => xml('<Hangup/>');

/** Plays `parts`. With `keyPath` it waits for one key and sends it there; no key is sent there too, without Digits. */
export async function playXml(parts, keyPath = null) {
  await prepareSpeech(parts);
  const base = `${plivoConfig().publicUrl}/api/voice/plivo`;
  const plays = parts.map((p) => `<Play>${base}/audio/${clipKey(p)}.wav</Play>`).join('');
  if (!keyPath) return xml(`${plays}<Hangup/>`);
  const url = `${base}/key/${keyPath}`;
  return xml(
    `<GetDigits action="${url}" method="POST" numDigits="1" timeout="${KEY_WAIT_SECONDS}" retries="1" finishOnKey="none" validDigits="0123456789*#">${plays}</GetDigits>` +
      `<Redirect method="POST">${url}</Redirect>`
  );
}

/**
 * Signature V3 of a POST: HMAC-SHA256 (auth token) of "<url>?<name1><value1><name2><value2>....<nonce>", names sorted.
 * The same as validateV3Signature in Plivo's Node SDK, for addresses without a query string.
 */
export function plivoSignature(url, params, nonce, authToken) {
  const names = Object.keys(params).sort();
  const text = names.map((n) => (Array.isArray(params[n]) ? [...params[n]].sort().map((v) => n + v).join('') : n + params[n])).join('');
  return crypto.createHmac('sha256', authToken).update(`${url}${names.length ? '?' : ''}${text}.${nonce}`).digest('base64');
}

export function isFromPlivo(path, params, headers) {
  const { authToken, publicUrl } = plivoConfig();
  const nonce = headers['x-plivo-signature-v3-nonce'];
  if (!authToken || !nonce) return false;
  const expected = Buffer.from(plivoSignature(publicUrl + path, params, nonce, authToken));
  return `${headers['x-plivo-signature-v3'] || ''},${headers['x-plivo-signature-ma-v3'] || ''}`
    .split(',')
    .map((s) => Buffer.from(s.trim()))
    .some((s) => s.length === expected.length && crypto.timingSafeEqual(s, expected));
}

const BUSY = /busy/i;
const NOT_ANSWERED = /no.?answer|reject|cancel|timeout|normal|decline/i;

/** What Plivo reports at the end of a call that nobody answered, as { outcome, note } for finishCall. */
export function unansweredResult(params) {
  const cause = String(params.HangupCauseName || params.HangupCause || '');
  const status = String(params.CallStatus || '');
  if (BUSY.test(cause) || (!cause && BUSY.test(status))) return { outcome: 'busy' };
  if (NOT_ANSWERED.test(cause) || (!cause && status !== 'failed')) return { outcome: 'not_answered' };
  return { outcome: 'failed', note: `Plivo: ${cause || status}${params.HangupCauseCode ? ` (${params.HangupCauseCode})` : ''}` };
}
