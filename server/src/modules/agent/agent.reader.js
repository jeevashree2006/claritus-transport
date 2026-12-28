/**
 * Reads what a transporter wrote on WhatsApp.
 *  - readDetails:     truck number, driver mobile and truck type, wherever they are in the message
 *  - readOffer:       their rate for the enquiry, or that they declined
 *  - readTripDetails: vehicle number, driver name, driver mobile, reporting time
 *
 * With OPENROUTER_API_KEY (preferred) or ANTHROPIC_API_KEY set, an LLM reads the message (handles "23.5k", Tamil/Hindi mixed text,
 * "same as last time", several messages, ...). Without a key - or if the call fails - simple
 * built-in rules are used, so the flow never stops because of the LLM.
 */
import { logger } from '../../utils/logger.js';
import Anthropic from '@anthropic-ai/sdk';
import { agentConfig, isLlmEnabled, llmProvider } from './agent.config.js';

let client = null;
const getClient = () => (client ||= new Anthropic({ apiKey: agentConfig.llm.apiKey, maxRetries: 2, timeout: 60_000 }));

const SYSTEM = `You read WhatsApp messages that Indian road transporters (truck owners and fleet operators)
send to a company's transport coordinator. Messages are short and informal and may mix English with
Tamil, Hindi, Kannada or Telugu words written in English letters. Amounts are in Indian rupees:
"23.5k" means 23500, "1.2 lakh" means 120000, "23,500/-" means 23500. A 10-digit number starting
with 6-9 is a mobile number, never an amount. Indian vehicle numbers look like "TN 70 AB 4521".
Only report what the transporter actually wrote; use an empty value when something is not stated.`;

/** Asks whichever LLM is configured (OpenRouter first, then Claude directly) for JSON matching `schema`. */
/**
 * Options: { system, maxTokens, file: { name, mime, base64 } } - `file` is an image or PDF the model reads
 * together with the instruction (delivery documents).
 */
export function askLLM(instruction, schema, options = {}) {
  return llmProvider() === 'openrouter' ? askOpenRouter(instruction, schema, options) : askClaude(instruction, schema, options);
}

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
const MAX_OPENROUTER_TOKENS = 16000; // ceiling for the retry after a "length" cut-off

async function askOpenRouter(instruction, schema, { system = SYSTEM, maxTokens = 2000, file = null } = {}) {
  let content = instruction;
  let plugins;
  if (file) {
    const dataUrl = `data:${file.mime};base64,${file.base64}`;
    const part =
      file.mime === 'application/pdf'
        ? { type: 'file', file: { filename: file.name, file_data: dataUrl } }
        : { type: 'image_url', image_url: { url: dataUrl } };
    content = [{ type: 'text', text: instruction }, part];
    // PDFs: OpenRouter's free text extraction, so models that only read images can still read a typed PDF
    if (file.mime === 'application/pdf') plugins = [{ id: 'file-parser', pdf: { engine: 'pdf-text' } }];
  }
  // Reasoning models spend part of max_tokens thinking; when that leaves no room for the answer
  // (finish reason "length"), the same request is tried again with a larger budget.
  let budget = maxTokens;
  // Free models (":free") and some providers can't honour a strict JSON schema (OpenRouter answers 404 "No endpoints
  // found that can handle the requested parameters"). Then plain JSON mode is used and the schema is given in the prompt.
  let lenient = /:free$/.test(agentConfig.openRouter.model);
  const bodyFor = (tokens) =>
    JSON.stringify(
      lenient
        ? {
            model: agentConfig.openRouter.model,
            max_tokens: tokens,
            response_format: { type: 'json_object' },
            ...(plugins ? { plugins } : {}),
            messages: [
              { role: 'system', content: `${system}\n\nAnswer with one JSON object only, no other text, that follows this JSON schema:\n${JSON.stringify(schema)}` },
              { role: 'user', content },
            ],
          }
        : {
            model: agentConfig.openRouter.model,
            max_tokens: tokens,
            reasoning: { effort: 'low' },
            response_format: { type: 'json_schema', json_schema: { name: 'reply', strict: true, schema } },
            provider: { require_parameters: true }, // only route to providers that honour the JSON schema
            ...(plugins ? { plugins } : {}),
            messages: [
              { role: 'system', content: system },
              { role: 'user', content },
            ],
          }
    );

  let lastError;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    let res;
    try {
      res = await fetch(OPENROUTER_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${agentConfig.openRouter.apiKey}`, 'Content-Type': 'application/json' },
        body: bodyFor(budget),
        signal: AbortSignal.timeout(file ? 120_000 : 60_000),
      });
    } catch (error) {
      lastError = error; // network error or timeout: retry
      continue;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) {
      const status = data.error?.code || res.status;
      lastError = new Error(`OpenRouter ${status}: ${data.error?.message || res.statusText}`);
      if (Number(status) === 404 && !lenient) {
        lenient = true; // no provider honours the strict schema: try plain JSON mode
        continue;
      }
      if (status === 429 || Number(status) >= 500) {
        await new Promise((r) => setTimeout(r, attempt * 1000));
        continue;
      }
      throw lastError; // 400/401/402/403: retrying won't help
    }
    const choice = data.choices?.[0];
    const text = choice?.message?.content;
    const cutOff = choice?.finish_reason === 'length';
    if (cutOff && budget < MAX_OPENROUTER_TOKENS) {
      // Ran out of room (usually spent on reasoning) before or while writing the JSON: retry with more.
      budget = Math.min(budget * 3, MAX_OPENROUTER_TOKENS);
      lastError = new Error('No answer from OpenRouter (finish reason: length).');
      continue;
    }
    if (!text) throw new Error(`No answer from OpenRouter (finish reason: ${choice?.finish_reason || 'unknown'}).`);
    try {
      // Some models wrap the JSON in ```json fences or add a sentence around it.
      const json = text.includes('{') ? text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1) : text;
      return JSON.parse(json);
    } catch {
      throw new Error(`OpenRouter's answer was not complete JSON (finish reason: ${choice?.finish_reason || 'unknown'}).`);
    }
  }
  throw lastError;
}

async function askClaude(instruction, schema, { system = SYSTEM, maxTokens = 2000, file = null } = {}) {
  const content = file
    ? [
        file.mime === 'application/pdf'
          ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: file.base64 } }
          : { type: 'image', source: { type: 'base64', media_type: file.mime, data: file.base64 } },
        { type: 'text', text: instruction },
      ]
    : instruction;
  const response = await getClient().beta.messages.create({
    model: agentConfig.llm.model,
    max_tokens: maxTokens,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default', // if the model declines, the API retries on a suitable fallback model
    system,
    output_config: { effort: 'low', format: { type: 'json_schema', schema } },
    messages: [{ role: 'user', content }],
  });
  if (response.stop_reason === 'refusal') throw new Error('The model declined to read this message.');
  const text = response.content.find((b) => b.type === 'text')?.text;
  if (!text) throw new Error(`No answer from the model (stop reason: ${response.stop_reason}).`);
  return JSON.parse(text);
}

/* ------------------------------------------------------------------ quotes */

const QUOTE_SCHEMA = {
  properties: {
    intent: {
      type: 'string',
      enum: ['quote', 'decline', 'question', 'other'],
      description: 'quote = gives a rate; decline = no vehicle / not interested; question = asks something back',
    },
    vehicle_available: { type: 'string', enum: ['yes', 'no', 'unknown'] },
    summary: { type: 'string', description: 'One short sentence in English for the coordinator' },
  },
};

// "Truck breakdown, can't come" from a transporter who was already approved / booked. Narrow on purpose
// ("no cancel, coming", "not cancelled" and "won't come late" are not back-outs):
// trip answers like "can't come before 8am" or "I can't drive, driver Ravi 98400 12345" have digits and are
// read as details instead.
const BACKOUT_RE = new RegExp(
  String.raw`(?<![\p{L}\p{M}\p{N}_])(break\s?down|(?<!(?:no|not|don'?t|dont|never|illa)\s+)cancel(?:l?ed)?|can'?t\s+(?:do|come|take|make|send)|cannot\s+(?:do|come|take|make|send)|won'?t\s+(?:come|do)(?!\s+late)|not\s+coming|no\s+(?:truck|vehicle|lorry|vandi)|backing\s+out|vandi\s+illa|varala|vara\s+mudiyathu|வண்டி\s+இல்ல|வர\s+முடியாது)(?![\p{L}\p{M}\p{N}_])`,
  'iu'
);
export function isBackOut(text) {
  const s = String(text || '');
  return !/\d/.test(s) && BACKOUT_RE.test(s);
}

// No bare "sorry" (as in "sorry, what time loading?") and no "full" (as in "full load").
const DECLINE_RE = /\b(no vehicle|not available|vehicle (is )?not|can'?t|cannot|unable|no truck|not possible|busy)\b/i;

/**
 * Rule-based rate reader: the LAST plausible rupee amount (a later message corrects an earlier one).
 * Dates, vehicle numbers and phone numbers are removed first, and a bare year (2025) is not an amount.
 */
export function ruleQuote(text) {
  const raw = String(text || '');
  const clean = raw
    .replace(/\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b/g, ' ') // dates: 15/12/2025, 15-12-25, 15.12.2025
    .replace(/\b\d{4}[/.-]\d{1,2}[/.-]\d{1,2}\b/g, ' ') // dates: 2025-12-15
    // (spaces only, never a line break: the messages are joined with new lines, and "65000\n70000" are two rates)
    .replace(/\b(?!rs)[A-Z]{2}[ \t-]?\d{1,2}[ \t-]?[A-Z]{1,3}[ \t-]?\d{4}\b/gi, ' ') // vehicle numbers: TN 70 AB 4521
    .replace(/(?<!\d)(?:\+?91[ \t-]?)?[6-9]\d{4}[ \t-]?\d{5}(?!\d)/g, ' '); // phones: 9840012345, 98400 12345, +91 ...
  // The latest amount counts ("not 52000, 48000 ok" -> 48000), except add-ons: an amount after "+",
  // "loading", "extra", "total"... or followed by charges / km is not the rate ("45000 + 1500 loading",
  // "Rate 45000\nLoading 1500", "45000, total 1200 km"). A line with only add-ons doesn't replace the rate.
  let amount = 0;
  const re = /(₹|\brs\.?|\binr)?\s*(\d{1,3}(?:,\d{2,3})+|\d+(?:\.\d+)?)\s*(k|thousand|lakh|lakhs|lac|l)?\b/gi;
  const EXTRA_BEFORE = /(\+|\bplus|\bloading|\bunloading|\bextra|\bhalting|\btoll|\btotal|\bdistance|\badvance)\s*(charges?|amount)?\s*[:=-]?\s*(₹|rs\.?)?\s*$/i;
  // ("52000/- loading extra 2000": the 52000 is the rate; "1500/- extra" is an add-on)
  const EXTRA_AFTER = /^\s*(?:extra|loading|unloading|charges?|halting|toll|km|kms|kilomet|advance|\/-\s*(?:extra|charges?|km|kms))/i;
  let biggest = 0; // fallback when every amount looks like an add-on ("45000 loading la")
  for (const line of clean.split(/\r?\n/)) {
    const candidates = [];
    for (const m of line.matchAll(re)) {
      const before = line.slice(0, m.index + (m[0].length - m[0].trimStart().length));
      const after = line.slice(m.index + m[0].length);
      const extra = EXTRA_BEFORE.test(before) || EXTRA_AFTER.test(after);
      const digits = m[2].replace(/,/g, '');
      if (/^[6-9]\d{9}$/.test(digits)) continue; // mobile number
      const unit = (m[3] || '').toLowerCase();
      if (!m[1] && !unit && /^(19|20)\d{2}$/.test(digits)) continue; // a year, not a rate
      let value = Number(digits);
      if (unit === 'k' || unit === 'thousand') value *= 1000;
      else if (unit) value *= 100000;
      if (value >= 500 && value <= 10000000) {
        candidates.push({ value: Math.round(value), marked: Boolean(m[1]), extra });
        biggest = Math.max(biggest, Math.round(value));
      }
    }
    const rates = candidates.filter((c) => !c.extra);
    if (!rates.length) continue;
    const marked = rates.filter((c) => c.marked);
    amount = (marked.length ? marked : rates)[(marked.length ? marked : rates).length - 1].value;
  }
  if (!amount) amount = biggest;
  const declined = !amount && DECLINE_RE.test(raw);
  return {
    intent: amount ? 'quote' : declined ? 'decline' : raw.includes('?') ? 'question' : 'other',
    amount,
    vehicleAvailable: declined ? false : amount ? true : null,
    summary: amount ? `Quoted ₹${amount.toLocaleString('en-IN')}` : declined ? 'Declined / no vehicle' : 'Replied without a rate',
    source: 'rules',
  };
}

// "One Ton1350", "per ton 1350", "1350/ton", "1350 pmt", "ton ku 1350", "ஒரு டன் 1350": a rate for ONE tonne.
// A marker is required, so "23 ton 31000" stays a whole-trip rate.
const TON = String.raw`(?:tonn?(?:e)?s?|m\.?t|டன்|టన్ను?)`;
const RUPEES = String.raw`(?:₹|rs\.?|inr)?`;
const NUM = String.raw`(\d{1,2},\d{3}|\d+(?:\.\d+)?)\s*(k\b)?`;
const PER_TON = [
  // marker, then the number: "per ton 1350", "permt-1350"
  new RegExp(String.raw`(?:(?<![a-z\d.])(?:per|one|1|oru|each|a)[\s.]*(?:metric\s*)?${TON}|(?<![a-z])p\.?m\.?t|ஒரு\s*டன்\S*|(?<![a-z])ton(?:ne)?\s*ku|டன்னுக்கு|టన్నుకు)[\s.:=-]*${RUPEES}\s*${NUM}`, 'i'),
  // number, then the marker: "1350/ton", "1325.permt", "1350 per m.t"
  new RegExp(String.raw`(?<![\d,.])${NUM}\s*(?:rs\.?|rupees|₹|\/-)?[\s.,-]*(?:(?:\/|per|a\b)[\s.]*(?:metric\s*)?${TON}|p\.?m\.?t)(?![a-z])`, 'i'),
];

/**
 * The whole-trip rate when the latest rate they wrote is per tonne (rate x the load's tonnes); null otherwise.
 * Lines are read newest first: a later whole-trip amount replaces an earlier per-tonne one.
 */
export function perTonQuote(text, quantityTonnes) {
  const tonnage = Number(quantityTonnes);
  if (!(tonnage > 0)) return null;
  for (const line of String(text || '').split(/\r?\n/).reverse()) {
    const m = PER_TON[0].exec(line) || PER_TON[1].exec(line);
    const rate = m ? Number(m[1].replace(/,/g, '')) * (m[2] ? 1000 : 1) : 0;
    if (rate >= 100 && rate <= 20000) {
      const amount = Math.round(rate * tonnage);
      const inr = (n) => `₹${n.toLocaleString('en-IN')}`;
      return {
        intent: 'quote',
        amount,
        vehicleAvailable: true,
        summary: `Quoted ${inr(rate)} per tonne x ${tonnage} t = ${inr(amount)}`,
        source: 'rules',
        perTon: { rate, tonnes: tonnage },
      };
    }
    if (ruleQuote(line).amount) return null;
  }
  return null;
}

/* ---- the four details in one message: rate, driver mobile, truck number, truck type ---- */

const STATE_CODES = 'AN|AP|AR|AS|BR|CG|CH|DD|DL|DN|GA|GJ|HP|HR|JH|JK|KA|KL|LA|LD|MH|ML|MN|MP|MZ|NL|OD|OR|PB|PY|RJ|SK|TN|TR|TS|TG|UA|UK|UP|WB';
const TRUCK_RE = new RegExp(String.raw`(?<![a-z\d])(${STATE_CODES})[ \t.-]{0,2}(\d{1,2})[ \t.-]{0,2}(?!ton)([a-z]{1,3})[ \t.-]{0,2}(\d{3,4})(?!\d)`, 'gi');
// Two groups of five digits; in "65000 98400 12345" the phone number is the last two groups, not the first two.
const PHONE_RE = /(?<!\d)(?:\+?91[ \t-]?)?(?:[6-9]\d{9}|[6-9]\d{4}[ \t-]?(?![6-9]\d{4}[ \t-]\d{5}(?!\d))\d{5})(?!\d)/g;
const WHEEL_RE = /(?<!\d)(4|6|8|10|12|14|16|18|20|22)[ \t-]*(?:wheel(?:er)?s?|whee?l(?:er)?s?|whl|வீலர்|வீல்|வீலு|சக்கர\S*|వీలర్|వీల్|చక్రాల\S*)/giu;
const BODY_RE = /(?<![a-z])(?:(\d{2})\s*(?:ft|feet|foot)\s*)?(container|trailer|taurus|eicher|tipper)(?![a-z])/gi;

/**
 * The truck number, driver mobile and truck type in any order, on one line or many; the latest of each wins.
 * `rest` is what is left of the text, so none of their digits can be read as the rate.
 */
export function readDetails(text) {
  const found = { vehicleNo: '', driverMobile: '', vehicleType: '' };
  let rest = String(text || '').replace(/^[ \t]*[1-9][ \t]*[.)][ \t]*(?=\d{3,}|[^\d\s])/gm, ''); // "1. 12000" is a numbered list; "1.5 lakh" is not
  rest = rest.replace(TRUCK_RE, (m, state, no, series, last) => {
    found.vehicleNo = [state, no, series, last].join(' ').toUpperCase();
    return ' ';
  });
  rest = rest.replace(PHONE_RE, (m) => {
    found.driverMobile = m.replace(/\D/g, '').slice(-10);
    return ' ';
  });
  rest = rest.replace(WHEEL_RE, (m, n) => {
    found.vehicleType = `${n} wheel`;
    return ' ';
  });
  if (!found.vehicleType) {
    rest = rest.replace(BODY_RE, (m, feet, body) => {
      found.vehicleType = `${feet ? `${feet} ft ` : ''}${body.toLowerCase()}`;
      return ' ';
    });
  }
  return { ...found, rest: rest.replace(/\d+(?:\.\d+)?\s*(?:kms?|kilomet\w*|கி\.?மீ|కి\.?మీ)(?![a-z])/gi, ' ') };
}

const TOTAL_RE = /(?<![a-z])(?:total|motham|mothama|mottham|full\s*(?:rate|trip|load)|whole|lump\s*sum)|மொத்த|மொத்தம்|మొత్తం/i;

/** The figure they wrote and what it is for: basis 'per_ton', 'total', '' (they didn't say) or 'thousands' ("12" for 12,000). */
export function ruleOffer(rest) {
  const text = String(rest || '');
  const perTon = perTonQuote(text, 1);
  if (perTon) return { intent: 'quote', figure: perTon.perTon.rate, basis: 'per_ton', vehicleAvailable: true, summary: 'Sent a rate per ton' };
  const read = ruleQuote(text);
  let figure = read.amount;
  let basis = figure && text.split('\n').some((l) => TOTAL_RE.test(l) && ruleQuote(l).amount === figure) ? 'total' : '';
  if (!figure) {
    const bare = /^\s*(?:rate|ரேட்|రేటు)?[\s:=-]*(?:rs\.?|₹)?\s*(\d{1,4})\s*(?:\/-|rs\.?)?\s*$/iu.exec(text);
    const n = bare ? Number(bare[1]) : 0;
    if (n >= 100) figure = n; // also 1900-2099, which ruleQuote takes for a year
    else if (n > 0) {
      figure = n * 1000;
      basis = 'thousands';
    }
  }
  return { intent: figure ? 'quote' : read.intent, figure, basis, vehicleAvailable: figure ? true : read.vehicleAvailable, summary: figure ? 'Sent a rate' : read.summary };
}

const OFFER_SCHEMA = {
  type: 'object',
  properties: {
    intent: QUOTE_SCHEMA.properties.intent,
    figure: { type: 'number', description: 'The rate in rupees exactly as quoted, never multiplied; 0 when they gave none' },
    basis: { type: 'string', enum: ['per_ton', 'total', 'not_said'], description: 'What they SAID the rate is for: one ton, or the whole load; not_said when they only wrote a number' },
    vehicle_available: QUOTE_SCHEMA.properties.vehicle_available,
    summary: QUOTE_SCHEMA.properties.summary,
  },
  required: ['intent', 'figure', 'basis', 'vehicle_available', 'summary'],
  additionalProperties: false,
};

/** ruleOffer(), or the LLM for wording the rules may misread. `rest` comes from readDetails(). */
export async function readOffer(rest, ctx) {
  const rules = ruleOffer(rest);
  if (!/[\p{L}\p{N}]/u.test(rest)) return rules;
  const onlyANumber = rules.figure && !/\p{L}{3,}/u.test(rest.replace(/rate|ரேட்|రేటు/giu, ''));
  if (!isLlmEnabled() || rules.basis === 'per_ton' || onlyANumber) return rules;
  try {
    const out = await askLLM(
      `Enquiry ${ctx.requirementNo}: ${ctx.route}, ${ctx.material}, ${ctx.quantity}, vehicle ${ctx.vehicle}, loading ${ctx.loadingDate}.\n` +
        `We asked the transporter for a rate per ton. Their WhatsApp message (phone and truck numbers removed):\n"""\n${rest}\n"""\n` +
        'What is their answer? If they gave several rates, use the latest one.',
      OFFER_SCHEMA
    );
    const figure = out.figure >= 100 && out.figure <= 10000000 ? Math.round(out.figure) : 0;
    return {
      intent: figure ? 'quote' : out.intent === 'quote' ? 'other' : out.intent,
      figure,
      basis: out.basis === 'not_said' ? '' : out.basis,
      vehicleAvailable: out.vehicle_available === 'yes' ? true : out.vehicle_available === 'no' ? false : null,
      summary: String(out.summary || '').slice(0, 300),
    };
  } catch (error) {
    logger.warn(`[agent:llm] Falling back to rules for a rate: ${error.message}`);
    return rules;
  }
}

const MAX_PER_TON = 20000;

/**
 * What the figure means for this load. We ask for a rate per ton, so a plain number is one, unless that makes no
 * sense (over MAX_PER_TON, or a total above `limit`): then { ask: true } and the transporter says which it is.
 */
export function priceOffer({ figure, basis }, tonnes, limit = null) {
  const n = Number(tonnes);
  const perTon = Math.round(figure * n);
  if (basis === 'total' || !(n > 0) || n === 1) return { total: figure };
  if (basis === 'per_ton') return { total: perTon, rate: figure };
  if (basis === 'thousands' || figure > MAX_PER_TON || (limit && perTon > limit)) return { ask: true };
  return { total: perTon, rate: figure };
}

/* ------------------------------------------------------------------ trip details */

const TRIP_SCHEMA = {
  type: 'object',
  properties: {
    vehicle_no: { type: 'string', description: 'Vehicle registration number, e.g. TN 70 AB 4521; empty if not given' },
    driver_name: { type: 'string', description: 'Driver name; empty if not given' },
    driver_mobile: { type: 'string', description: 'Driver 10-digit mobile number; empty if not given' },
    reporting_at: {
      type: 'string',
      description: 'When the vehicle reports for loading as YYYY-MM-DD HH:MM (24h); empty if not given',
    },
    summary: { type: 'string', description: 'One short sentence in English for the coordinator' },
  },
  required: ['vehicle_no', 'driver_name', 'driver_mobile', 'reporting_at', 'summary'],
  additionalProperties: false,
};

const VEHICLE_RE = /\b([A-Z]{2})[\s-]?(\d{1,2})[\s-]?([A-Z]{0,3})[\s-]?(\d{1,4})\b/i;

export function normaliseVehicleNo(raw) {
  const m = String(raw || '').toUpperCase().match(VEHICLE_RE);
  if (!m || (!m[3] && m[4].length < 4)) return '';
  return [m[1], m[2], m[3], m[4]].filter(Boolean).join(' ');
}

export function normaliseMobile(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  const ten = digits.slice(-10);
  return /^[6-9]\d{9}$/.test(ten) && (digits.length === 10 || digits.length === 12) ? ten : '';
}

/** Rule-based reader for vehicle and driver details. */
// Words that show a comma-separated part is not a driver's name (time, replies, vehicle words).
const NOT_A_NAME = new Set(
  ('today tomorrow tonight evening morning night afternoon noon pm am hrs hours mins min at by on ' +
    'ok okay k thanks thank thx you yes no sir madam mam anna bro hi hello sure done noted fine ' +
    'vehicle lorry truck tempo driver name mobile mob phone number no reporting report loading load ' +
    'unloading ready available reach reached will coming come sent send details detail time date the and')
    .split(' ')
);

export function ruleTripDetails(text) {
  // Messages are joined with line breaks, oldest first: nothing is read across a line break,
  // and when a value appears more than once the latest one wins (a correction).
  const clean = String(text || '');
  const last = (arr) => (arr.length ? arr[arr.length - 1] : '');

  const mobiles = [...clean.replace(/(\d)[ \t-](?=\d)/g, '$1').matchAll(/(?:\+?91)?[6-9]\d{9}\b/g)].map((m) => normaliseMobile(m[0]));
  const labelled = (line) =>
    [...line.matchAll(/(?:driver(?:[ \t]*name)?|name)[ \t]*(?:is|[:\-=])?[ \t]*([A-Za-z][A-Za-z.]*(?:[ \t]+[A-Za-z][A-Za-z.]*){0,3})/gi)]
      .map((m) => m[1].replace(/[ \t]+(mobile|mob|phone|ph|no|number|vehicle|lorry|truck|and)\b.*$/i, '').trim())
      .filter((n) => n.length >= 2 && !/^(mobile|mob|phone|ph|no|number|vehicle|details?)$/i.test(n));
  // A plain name with no label: "TN88Y2369, velu, 9360497775" or a message that is just "Velu".
  const plain = (line) =>
    line
      // "Ravi 98765 43210": take the phone number out first, so the name beside it is still found
      .replace(/(?:\+?91[ \t-]?)?[6-9]\d{4}[ \t-]?\d{5}\b/g, ',')
      .split(/[,;|/]+/)
      .map((p) => p.trim())
      .filter((p) => /^[A-Za-z][A-Za-z.]*(?:\s+[A-Za-z][A-Za-z.]*){0,2}$/.test(p) && p.replace(/\./g, '').length >= 2)
      .filter((p) => !p.split(/\s+/).some((w) => NOT_A_NAME.has(w.toLowerCase().replace(/\./g, ''))))
      .filter((p) => !normaliseVehicleNo(p));
  // Per message, oldest first, so a later name (a correction) wins.
  const names = clean.split('\n').flatMap((line) => {
    const found = labelled(line);
    return found.length ? found : plain(line);
  });
  const withoutPhones = clean.replace(/(?:\+?91[ \t-]?)?[6-9]\d{4}[ \t-]?\d{5}\b/g, ' ');
  const vehicles = withoutPhones.split('\n').map(normaliseVehicleNo).filter(Boolean);
  return {
    vehicleNo: last(vehicles),
    driverName: last(names),
    driverMobile: last(mobiles.filter(Boolean)),
    reportingAt: '',
    summary: 'Read with built-in rules',
    source: 'rules',
  };
}

export async function readTripDetails(text, ctx) {
  if (!isLlmEnabled()) return ruleTripDetails(text);
  try {
    const out = await askLLM(
      `Approved trip ${ctx.requirementNo}: ${ctx.route}, loading date ${ctx.loadingDate}. Today is ${ctx.today}.\n` +
        `The transporter's WhatsApp messages after we asked for the vehicle and driver details, oldest first:\n"""\n${text}\n"""\n` +
        'Extract the latest details they gave.',
      TRIP_SCHEMA
    );
    const reporting = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(out.reporting_at) ? out.reporting_at : '';
    return {
      vehicleNo: normaliseVehicleNo(out.vehicle_no),
      driverName: String(out.driver_name || '').trim().slice(0, 120),
      driverMobile: normaliseMobile(out.driver_mobile),
      reportingAt: reporting,
      summary: String(out.summary || '').slice(0, 300),
      source: 'llm',
    };
  } catch (error) {
    logger.warn(`[agent:llm] Falling back to rules for trip details: ${error.message}`);
    return ruleTripDetails(text);
  }
}

/* ------------------------------------------------------------------ delivery documents (POD) */

const DOC_SYSTEM = `You check delivery documents for an Indian transport coordinator: proof of delivery (POD),
signed and stamped received copies, lorry receipts (LR / consignment notes) and delivery challans.
They are often photos of paper, partly handwritten, in English or mixed with Tamil, Hindi, Kannada or Telugu.
Read only what is actually on the document; never guess. Compare it with the trip details you are given.
Indian vehicle numbers look like "TN 70 AB 4521"; spacing and dashes don't matter. Place names can be spelt
differently (Bengaluru/Bangalore, Chennai/Madras) or include an area or company address in that city - that is a match.`;

const DOC_FIELDS = ['requirement_no', 'vehicle_no', 'transporter', 'driver', 'from_place', 'to_place', 'material', 'quantity', 'date', 'signature', 'stamp'];

const DOC_SCHEMA = {
  type: 'object',
  properties: {
    readable: { type: 'boolean', description: 'false if the image/PDF is too blurred, cut off or is not a document' },
    document_type: { type: 'string', description: 'e.g. POD / received copy, lorry receipt, delivery challan, invoice, other' },
    extracted: {
      type: 'object',
      properties: {
        document_number: { type: 'string', description: 'POD / LR / challan number; empty if none' },
        document_date: { type: 'string', description: 'Date on the document as YYYY-MM-DD; empty if none' },
        vehicle_no: { type: 'string' },
        from_place: { type: 'string' },
        to_place: { type: 'string' },
        material: { type: 'string' },
        quantity: { type: 'string', description: 'With unit, as written' },
        received_by: { type: 'string', description: 'Name of the person who received the goods; empty if none' },
        damage_remarks: { type: 'string', description: 'Any damage / shortage / short-receipt remark; empty if none' },
      },
      required: ['document_number', 'document_date', 'vehicle_no', 'from_place', 'to_place', 'material', 'quantity', 'received_by', 'damage_remarks'],
      additionalProperties: false,
    },
    checks: {
      type: 'array',
      description: `One entry for each of: ${DOC_FIELDS.join(', ')}`,
      items: {
        type: 'object',
        properties: {
          field: { type: 'string', enum: DOC_FIELDS },
          found: { type: 'string', description: 'What the document shows for this item; empty if not on it' },
          status: { type: 'string', enum: ['match', 'mismatch', 'not_found'] },
          note: { type: 'string', description: 'Short reason, in English' },
        },
        required: ['field', 'found', 'status', 'note'],
        additionalProperties: false,
      },
    },
    summary: { type: 'string', description: 'Two short sentences for the admin: what the document is and whether it fits this trip' },
  },
  required: ['readable', 'document_type', 'extracted', 'checks', 'summary'],
  additionalProperties: false,
};

const EXPECTED_FOR = (e) => ({
  requirement_no: [e.requirementNo, e.salesOrderRef].filter(Boolean).join(' or sales order '),
  vehicle_no: e.vehicleNo,
  transporter: e.transporter,
  driver: [e.driverName, e.driverMobile].filter(Boolean).join(', '),
  from_place: e.from,
  to_place: e.to,
  material: e.material,
  quantity: e.quantity,
  date: `on or after the loading date ${e.loadingDate}${e.deliveryDate ? ` (expected delivery ${e.deliveryDate})` : ''}`,
  signature: 'receiver signature present',
  stamp: 'consignee company stamp/seal present',
});

const plainVehicle = (v) => normaliseVehicleNo(v).replace(/\s/g, '');

/**
 * Reads a delivery document and checks it against the trip.
 * `file` = { name, mime, base64 }; `expected` = requirement/booking details (see agent.service.js).
 * Returns { verdict: 'match'|'mismatch'|'unclear', readable, documentType, extracted, checks[], summary }.
 * Throws when no LLM is configured or the call fails (the caller stores the error; the admin checks by hand).
 */
export async function readDeliveryDocument(file, expected) {
  if (!isLlmEnabled()) throw new Error('No AI reader configured (OPENROUTER_API_KEY or ANTHROPIC_API_KEY). Check the document by hand.');
  const want = EXPECTED_FOR(expected);
  const out = await askLLM(
    `Delivery document uploaded for trip ${expected.requirementNo}. The trip on record:\n` +
      DOC_FIELDS.map((f) => `- ${f}: ${want[f] || '(not recorded)'}`).join('\n') +
      `\nToday is ${expected.today}.\n` +
      'Read the attached document and check each item against the trip. Use not_found when the document does not show it; ' +
      'use mismatch only when it clearly shows something different. Our requirement number is internal and is often not on the document.',
    DOC_SCHEMA,
    { system: DOC_SYSTEM, maxTokens: 8000, file }
  );

  // One check per field, in a fixed order, with what we expected next to what was found.
  const byField = new Map((out.checks || []).map((c) => [c.field, c]));
  const checks = DOC_FIELDS.map((field) => {
    const c = byField.get(field) || { found: '', status: 'not_found', note: 'Not reported' };
    const found = String(c.found || '').trim();
    return {
      field,
      expected: want[field] || '',
      found: /^(not[_ ]?found|not on (the )?document|none|n\/?a|-)$/i.test(found) ? '' : found,
      status: c.status,
      note: String(c.note || ''),
    };
  });

  // The vehicle number is compared in code, not left to the model.
  const vehicle = checks.find((c) => c.field === 'vehicle_no');
  const foundVehicle = plainVehicle(vehicle.found || out.extracted?.vehicle_no);
  if (foundVehicle && expected.vehicleNo) {
    const same = foundVehicle === plainVehicle(expected.vehicleNo);
    vehicle.status = same ? 'match' : 'mismatch';
    vehicle.found = normaliseVehicleNo(vehicle.found || out.extracted.vehicle_no);
    if (!same) vehicle.note = `Document shows ${vehicle.found}, booking is ${expected.vehicleNo}`;
  }

  const KEY = ['vehicle_no', 'from_place', 'to_place', 'material', 'quantity'];
  const verdict = !out.readable
    ? 'unclear'
    : checks.some((c) => c.status === 'mismatch' && c.field !== 'requirement_no')
      ? 'mismatch'
      : checks.find((c) => c.field === 'vehicle_no').status === 'match' &&
          checks.filter((c) => KEY.includes(c.field) && c.status === 'match').length >= 3 &&
          checks.find((c) => c.field === 'signature').status === 'match'
        ? 'match'
        : 'unclear';

  return {
    verdict,
    readable: Boolean(out.readable),
    documentType: String(out.document_type || ''),
    extracted: out.extracted || {},
    checks,
    summary: String(out.summary || '').slice(0, 600),
  };
}

/* ------------------------------------------------------------------ questions from transporters */

const QUESTION_SCHEMA = {
  type: 'object',
  properties: {
    kind: {
      type: 'string',
      enum: ['question', 'rate', 'vehicle_details', 'decline', 'acknowledgement', 'other'],
      description:
        'question = asks for information or makes a request (with or without a question mark); rate = only gives a price; vehicle_details = vehicle number / driver; decline = no vehicle; acknowledgement = ok / thanks',
    },
    answer: {
      type: 'string',
      description: 'For a question whose answer is fully in the Facts: the WhatsApp reply. Otherwise an empty string.',
    },
  },
  required: ['kind', 'answer'],
  additionalProperties: false,
};

const QUESTION_SYSTEM = `You are the WhatsApp assistant of Claritas, a company that books trucks from Indian road
transporters. A transporter wrote to us. Messages are short and informal and may mix English with Tamil, Hindi,
Kannada or Telugu words written in English letters.
Answer ONLY from the Facts you are given. Never guess or invent anything. Never negotiate, accept, reject or promise
rates, payments, advances, approvals, bookings, dates or times that are not in the Facts. If the Facts don't fully
answer the question, leave answer empty.
When you can answer: reply politely in at most two short sentences, in the same language style the transporter used
(plain English if unsure). Don't greet at length and don't sign off.`;

const QUESTION_RE =
  /\?|^\s*(when|where|what|how|why|who|which|can|could|is|are|do|does|did|will|shall|any|enna|eppo|eppadi|enga|evlo|kab|kya|kaise|kitna|kahan|kaha|yaavaga|elli)\b/i;

/**
 * Is this message a question, and can it be answered from `facts` (plain text lines about the enquiry)?
 * Returns { isQuestion, canAnswer, answer, source }. Without an LLM, questions are detected with simple
 * rules and never answered (they go to the manager).
 */
export async function answerQuestion(message, facts) {
  const text = String(message || '').trim();
  const byRules = () => ({ isQuestion: QUESTION_RE.test(text), canAnswer: false, answer: '', source: 'rules' });
  if (!text) return { isQuestion: false, canAnswer: false, answer: '', source: 'rules' };
  if (!isLlmEnabled()) return byRules();
  try {
    const out = await askLLM(
      `Facts:\n${facts}\n\nThe transporter's latest WhatsApp message:\n"""\n${text}\n"""`,
      QUESTION_SCHEMA,
      { system: QUESTION_SYSTEM, maxTokens: 2000 }
    );
    // The rules also count: a message with '?' or starting with when/what/enna/kab... is a question either way.
    const isQuestion = out.kind === 'question' || QUESTION_RE.test(text);
    const answer = isQuestion ? String(out.answer || '').trim().slice(0, 600) : '';
    return { isQuestion, canAnswer: answer.length > 0, answer, source: 'llm' };
  } catch (error) {
    logger.warn(`[agent:llm] Falling back to rules for a question: ${error.message}`);
    return byRules();
  }
}
