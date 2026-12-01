/**
 * WhatsApp Cloud API (Meta) - sending messages and checking webhook signatures.
 * In test mode (no keys in server/.env) nothing is sent: the message is printed in the
 * server console and a fake message id is returned, so the rest of the flow still works.
 */
import crypto from 'node:crypto';
import { agentConfig, isWhatsAppTestMode } from './agent.config.js';

export class WhatsAppError extends Error {
  constructor(message, { retryable = false, code = null } = {}) {
    super(message);
    this.retryable = retryable;
    this.code = code;
  }
}

// Meta error codes: 131047 = more than 24 hours since the person last wrote (a template is needed),
// 130429/131048/131056 = rate limits, 131000/131016/2 = temporary errors on Meta's side.
const NEEDS_TEMPLATE = new Set([131047, 131026]);
const TEMPLATE_MISSING = 132001; // "template name does not exist in <language>"
const RETRYABLE_CODES = new Set([1, 2, 4, 80007, 130429, 131000, 131016, 131048, 131056]);

/** '98400 12345' -> '919840012345' (adds the country code to 10-digit numbers). */
export function toWhatsAppNumber(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 10) return `${agentConfig.whatsapp.countryCode}${digits}`;
  return digits;
}

/** Last 10 digits: how incoming numbers are matched to transporters. */
export const last10 = (raw) => String(raw || '').replace(/\D/g, '').slice(-10);

async function post(payload) {
  const { accessToken, phoneNumberId, apiVersion } = agentConfig.whatsapp;
  let response;
  try {
    response = await fetch(`https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', ...payload }),
      signal: AbortSignal.timeout(15000),
    });
  } catch (error) {
    throw new WhatsAppError(`Could not reach WhatsApp: ${error.message}`, { retryable: true });
  }

  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.error) {
    const code = body.error?.code ?? null;
    const detail = body.error?.error_data?.details || body.error?.message || `HTTP ${response.status}`;
    throw new WhatsAppError(`WhatsApp: ${detail}`, {
      code,
      retryable: response.status >= 500 || response.status === 429 || RETRYABLE_CODES.has(code),
    });
  }
  const id = body.messages?.[0]?.id;
  if (!id) throw new WhatsAppError('WhatsApp did not return a message id.', { retryable: true });
  return id;
}

/**
 * Sends one message. Free text is used when the transporter wrote to us in the last 24 hours;
 * otherwise (or when Meta says the window has closed) the approved template is used.
 * Returns { id, testMode, usedTemplate }.
 */
export async function sendMessage({ to, body, kind, templateParams, withinWindow }) {
  const number = toWhatsAppNumber(to);
  if (!/^\d{11,15}$/.test(number)) throw new WhatsAppError(`"${to}" is not a valid WhatsApp number.`);

  if (isWhatsAppTestMode()) {
    console.log(`[agent:whatsapp:test] to ${number} (${kind})\n  ${body.replace(/\n/g, '\n  ')}`);
    return { id: `test-${crypto.randomUUID()}`, testMode: true, usedTemplate: false };
  }

  const template = agentConfig.whatsapp.templates[kind];
  const sendTemplate = () =>
    post({
      to: number,
      type: 'template',
      template: {
        name: template,
        language: { code: agentConfig.whatsapp.templateLanguage },
        components: [
          { type: 'body', parameters: (templateParams || []).map((text) => ({ type: 'text', text: String(text) })) },
        ],
      },
    });

  if (withinWindow || !template || !templateParams) {
    try {
      const id = await post({ to: number, type: 'text', text: { preview_url: false, body } });
      return { id, testMode: false, usedTemplate: false };
    } catch (error) {
      if (!(error instanceof WhatsAppError) || !NEEDS_TEMPLATE.has(error.code) || !template || !templateParams) throw error;
    }
  }
  try {
    const id = await sendTemplate();
    return { id, testMode: false, usedTemplate: true };
  } catch (error) {
    // Template not created/approved yet (132001): send plain text instead. It is delivered when the
    // transporter wrote to the business number in the last 24 hours (the app may not know that while
    // the webhook isn't connected); otherwise Meta reports the failure later on the webhook.
    if (!(error instanceof WhatsAppError) || error.code !== TEMPLATE_MISSING) throw error;
    console.warn(`[agent:whatsapp] Template "${template}" is not available yet; sending ${kind} as plain text.`);
    const id = await post({ to: number, type: 'text', text: { preview_url: false, body } });
    // Meta accepts the text even when it can't be delivered; only the webhook says whether it arrived.
    return { id, testMode: false, usedTemplate: false, unconfirmed: true };
  }
}

/**
 * Downloads a photo/document a transporter sent (incoming message with a media id).
 * Meta gives a short-lived URL first, then the file itself; both need the access token.
 * Returns { buffer, mime }.
 */
export async function downloadMedia(mediaId) {
  if (isWhatsAppTestMode()) throw new WhatsAppError('WhatsApp is in test mode: files cannot be downloaded.');
  const { accessToken, apiVersion } = agentConfig.whatsapp;
  const auth = { Authorization: `Bearer ${accessToken}` };
  const metaRes = await fetch(`https://graph.facebook.com/${apiVersion}/${encodeURIComponent(mediaId)}`, {
    headers: auth,
    signal: AbortSignal.timeout(15000),
  });
  const meta = await metaRes.json().catch(() => ({}));
  if (!metaRes.ok || !meta.url) {
    throw new WhatsAppError(`WhatsApp media: ${meta.error?.message || `HTTP ${metaRes.status}`}`, { retryable: metaRes.status >= 500 });
  }
  const fileRes = await fetch(meta.url, { headers: auth, signal: AbortSignal.timeout(60000) });
  if (!fileRes.ok) throw new WhatsAppError(`WhatsApp media download: HTTP ${fileRes.status}`, { retryable: fileRes.status >= 500 });
  const buffer = Buffer.from(await fileRes.arrayBuffer());
  return { buffer, mime: String(meta.mime_type || fileRes.headers.get('content-type') || '').split(';')[0].trim() };
}

/** True when the webhook call really comes from Meta (X-Hub-Signature-256 over the raw body). */
export function isValidSignature(rawBody, signatureHeader) {
  const secret = agentConfig.whatsapp.appSecret;
  if (!secret) return process.env.NODE_ENV !== 'production'; // unsigned calls only outside production
  if (!rawBody || !signatureHeader?.startsWith('sha256=')) return false;
  const expected = Buffer.from(`sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`);
  const given = Buffer.from(signatureHeader);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}
