/**
 * WhatsApp Cloud API (Meta) - sending messages and checking webhook signatures.
 * In test mode (no keys in server/.env) nothing is sent: the message is printed in the
 * server console and a fake message id is returned, so the rest of the flow still works.
 */
import { logger } from '../../utils/logger.js';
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

/** Cuts a button or list title to WhatsApp's limit, counting characters (Tamil vowel signs count too). */
const fit = (s, max) => {
  const chars = [...String(s || '')];
  return chars.length <= max ? chars.join('') : chars.slice(0, max).join('').trim();
};

/**
 * The chat message itself: reply buttons (max 3), a list (max 10 rows), or plain text.
 * `interactive` is { buttons: [{ id, title }] } or { list: { button, title, rows: [{ id, title, description }] } }.
 */
export function chatPayload(body, interactive) {
  const text = String(body || '');
  if (interactive?.buttons?.length) {
    return {
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: text.slice(0, 1024) },
        action: {
          buttons: interactive.buttons.slice(0, 3).map((b) => ({ type: 'reply', reply: { id: String(b.id).slice(0, 256), title: fit(b.title, 20) } })),
        },
      },
    };
  }
  if (interactive?.list?.rows?.length) {
    const { list } = interactive;
    return {
      type: 'interactive',
      interactive: {
        type: 'list',
        body: { text: text.slice(0, 4096) },
        action: {
          button: fit(list.button, 20),
          sections: [
            {
              title: fit(list.title || list.button, 24),
              rows: list.rows.slice(0, 10).map((r) => ({
                id: String(r.id).slice(0, 200),
                title: fit(r.title, 24),
                ...(r.description ? { description: fit(r.description, 72) } : {}),
              })),
            },
          ],
        },
      },
    };
  }
  return { type: 'text', text: { preview_url: false, body: text } };
}

/**
 * Sends one message. Inside the 24-hour window (the transporter wrote to us recently) it goes as a chat
 * message with its buttons or list; otherwise (or when Meta says the window has closed) as the approved
 * template `templateKind` in the transporter's language (`lang`: 'ta' | 'en' | 'te').
 * Returns { id, testMode, usedTemplate, unconfirmed? }.
 */
export async function sendMessage({ to, body, kind, templateKind = kind, templateParams, withinWindow, interactive = null, lang = 'en' }) {
  const number = toWhatsAppNumber(to);
  if (!/^\d{11,15}$/.test(number)) throw new WhatsAppError(`"${to}" is not a valid WhatsApp number.`);

  if (isWhatsAppTestMode()) {
    const choices = (interactive?.buttons || interactive?.list?.rows || []).map((b) => `[${b.title}]`).join(' ');
    logger.info(`[agent:whatsapp:test] to ${number} (${kind}, ${lang})\n  ${body.replace(/\n/g, '\n  ')}${choices ? `\n  ${choices}` : ''}`);
    return { id: `test-${crypto.randomUUID()}`, testMode: true, usedTemplate: false };
  }

  // The bilingual language question is registered in English; everything else in the transporter's language.
  const templateLanguage = templateKind !== 'language' && (lang === 'ta' || lang === 'te') ? lang : agentConfig.whatsapp.templateLanguage;
  const { templates, templatesByLanguage } = agentConfig.whatsapp;
  const template = templateKind ? templatesByLanguage[templateKind]?.[templateLanguage] || templates[templateKind] : null;
  const hasTemplate = Boolean(template && templateParams);
  // Meta files an English template as "en" or as "en_US" / "en_GB" depending on how it was created, and answers
  // 132001 when the code doesn't match, so the other English codes are tried before giving up.
  const languageCodes = templateLanguage === 'en' ? ['en', 'en_US', 'en_GB'] : [templateLanguage];
  const sendTemplateIn = (code) =>
    post({
      to: number,
      type: 'template',
      template: {
        name: template,
        language: { code },
        components: templateParams.length
          ? [{ type: 'body', parameters: templateParams.map((text) => ({ type: 'text', text: String(text) })) }]
          : [],
      },
    });
  const sendTemplate = async () => {
    let lastError;
    for (const code of languageCodes) {
      try {
        const id = await sendTemplateIn(code);
        if (code !== templateLanguage) logger.info(`[agent:whatsapp] Template "${template}" was found as "${code}"; set WHATSAPP_TEMPLATE_LANGUAGE=${code} to use it first.`);
        return id;
      } catch (error) {
        if (!(error instanceof WhatsAppError) || error.code !== TEMPLATE_MISSING) throw error;
        lastError = error;
      }
    }
    throw lastError;
  };
  const sendChat = () => post({ to: number, ...chatPayload(body, interactive) });

  if (withinWindow || !hasTemplate) {
    try {
      const id = await sendChat();
      return { id, testMode: false, usedTemplate: false };
    } catch (error) {
      if (!(error instanceof WhatsAppError) || !NEEDS_TEMPLATE.has(error.code) || !hasTemplate) throw error;
    }
  }
  try {
    const id = await sendTemplate();
    return { id, testMode: false, usedTemplate: true };
  } catch (error) {
    // Template missing for this language (132001). Outside the 24-hour window a plain chat message can't be
    // delivered (Meta fails it later with 131047), so it is not sent: the message is reported as failed with the
    // reason, and the transporter gets nothing half-sent.
    if (!(error instanceof WhatsAppError) || error.code !== TEMPLATE_MISSING) throw error;
    logger.error(`[agent:whatsapp] Template "${template}" (${languageCodes.join('/')}) was not found by Meta (${error.message}). Nothing was sent for ${kind}.`);
    throw new WhatsAppError(
      `The WhatsApp template "${template}" (${languageCodes.join('/')}) was not found in Meta, so the ${kind} message was not sent. Check the template name and language in WhatsApp Manager.`,
      { retryable: false, code: TEMPLATE_MISSING }
    );
  }
}

/** Uploads a PDF to WhatsApp and returns its media id. */
async function uploadPdf(buffer, fileName) {
  const { accessToken, phoneNumberId, apiVersion } = agentConfig.whatsapp;
  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('type', 'application/pdf');
  form.append('file', new Blob([buffer], { type: 'application/pdf' }), fileName);
  let response;
  try {
    response = await fetch(`https://graph.facebook.com/${apiVersion}/${phoneNumberId}/media`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
      body: form,
      signal: AbortSignal.timeout(30000),
    });
  } catch (error) {
    throw new WhatsAppError(`Could not reach WhatsApp: ${error.message}`, { retryable: true });
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.id) {
    const code = body.error?.code ?? null;
    throw new WhatsAppError(`WhatsApp upload: ${body.error?.message || `HTTP ${response.status}`}`, {
      code,
      retryable: response.status >= 500 || response.status === 429 || RETRYABLE_CODES.has(code),
    });
  }
  return body.id;
}

/**
 * Sends a PDF. The English template `templateKind` (with a document header) is used first, because it arrives at
 * any time; until Meta has that template, the PDF goes as a normal document, which only arrives when the person
 * wrote to the business number in the last 24 hours (otherwise Meta reports the failure on the webhook).
 * Returns { id, testMode, usedTemplate }.
 */
export async function sendDocument({ to, buffer, fileName, caption, templateKind, templateParams = [] }) {
  const number = toWhatsAppNumber(to);
  if (!/^\d{11,15}$/.test(number)) throw new WhatsAppError(`"${to}" is not a valid WhatsApp number.`);
  if (isWhatsAppTestMode()) {
    logger.info(`[agent:whatsapp:test] ${fileName} (${Math.ceil(buffer.length / 1024)} KB) to ${number}\n  ${caption.replace(/\n/g, '\n  ')}`);
    return { id: `test-${crypto.randomUUID()}`, testMode: true, usedTemplate: false };
  }
  const document = { id: await uploadPdf(buffer, fileName), filename: fileName };
  const template = agentConfig.whatsapp.templates[templateKind];
  for (const code of ['en', 'en_US', 'en_GB']) {
    try {
      const id = await post({
        to: number,
        type: 'template',
        template: {
          name: template,
          language: { code },
          components: [
            { type: 'header', parameters: [{ type: 'document', document }] },
            { type: 'body', parameters: templateParams.map((text) => ({ type: 'text', text: String(text) })) },
          ],
        },
      });
      return { id, testMode: false, usedTemplate: true };
    } catch (error) {
      if (!(error instanceof WhatsAppError) || error.code !== TEMPLATE_MISSING) throw error;
    }
  }
  logger.warn(`[agent:whatsapp] Template "${template}" is not in Meta yet: ${fileName} goes as a normal document, which needs a message from that person in the last 24 hours.`);
  const id = await post({ to: number, type: 'document', document: { ...document, caption } });
  return { id, testMode: false, usedTemplate: false };
}

/**
 * Downloads a photo/document a transporter sent (incoming message with a media id).
 * Meta gives a short-lived URL first, then the file itself; both need the access token.
 * Returns { buffer, mime }, or { buffer: null, tooLarge: true } when the file is bigger than `maxBytes`
 * (checked from Meta's file_size and the Content-Length header before the file is read into memory).
 */
export async function downloadMedia(mediaId, { maxBytes = null } = {}) {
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
  if (maxBytes && Number(meta.file_size) > maxBytes) return { buffer: null, tooLarge: true, mime: String(meta.mime_type || '') };
  const fileRes = await fetch(meta.url, { headers: auth, signal: AbortSignal.timeout(60000) });
  if (!fileRes.ok) throw new WhatsAppError(`WhatsApp media download: HTTP ${fileRes.status}`, { retryable: fileRes.status >= 500 });
  if (maxBytes && Number(fileRes.headers.get('content-length')) > maxBytes) {
    await fileRes.body?.cancel().catch(() => {});
    return { buffer: null, tooLarge: true, mime: String(meta.mime_type || '') };
  }
  const buffer = Buffer.from(await fileRes.arrayBuffer());
  return { buffer, mime: String(meta.mime_type || fileRes.headers.get('content-type') || '').split(';')[0].trim() };
}

/** True when the webhook call really comes from Meta (X-Hub-Signature-256 over the raw body). */
export function isValidSignature(rawBody, signatureHeader) {
  const secret = agentConfig.whatsapp.appSecret;
  // Without the app secret, unsigned calls are accepted only in WhatsApp test mode (no live keys) outside
  // production. With live WhatsApp keys an unsigned call could fake transporter replies, so it is refused.
  if (!secret) return process.env.NODE_ENV !== 'production' && isWhatsAppTestMode();
  if (!rawBody || !signatureHeader?.startsWith('sha256=')) return false;
  const expected = Buffer.from(`sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`);
  const given = Buffer.from(signatureHeader);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}
