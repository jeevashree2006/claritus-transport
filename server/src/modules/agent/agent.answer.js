/**
 * Questions transporters ask on WhatsApp ("loading eppo?", "advance kidaikuma?", "where is the factory?").
 *
 *  - looksLikeQuestion: a quick check that works without an LLM
 *  - answerQuestion:    the LLM answers ONLY from the trip facts it is given; anything else
 *                       (payment terms, advance, exact address, ...) comes back as "can't answer",
 *                       and the agent then gives the manager's number from Settings > WhatsApp chat.
 */
import { logger } from '../../utils/logger.js';
import { isLlmEnabled } from './agent.config.js';
import { askLLM } from './agent.reader.js';
import { LANG_NAME, money } from './agent.messages.js';

// Question words in English, Tamil script and Tamil typed in English letters.
const QUESTION_WORDS =
  /\b(what|when|where|which|who|why|how|is|are|can|will|do|does|any|enna|ena|eppo|epo|eppa|enga|engey|yaaru|yaru|evlo|evvalo|ethana|ethanai|epdi|eppadi|kidaikuma|irukka|irukuma|varuma|pannalama|sollunga)\b|என்ன|எப்போ|எப்ப|எங்க|எங்கே|யாரு|எவ்வளவு|எத்தனை|எப்படி|கிடைக்குமா|இருக்கா|வருமா|ஏன்|சொல்லுங்க/i;

export function looksLikeQuestion(text) {
  const s = String(text || '').trim();
  if (!s) return false;
  return s.includes('?') || QUESTION_WORDS.test(s);
}

const SYSTEM = `You reply on WhatsApp, for the transport team of Claritas Recyclers (a waste recycling company in India),
to a road transporter or truck driver. Many are 40-50 years old: use short, simple, friendly, spoken words.
Answer ONLY from the trip facts you are given. If the facts do not answer the question - for example payment terms,
advance, exact address, contact person, detention or waiting charges, timings that are not listed, or anything about
other loads - you cannot answer: set can_answer to false. Never promise money, dates or anything not in the facts.
Write the answer in the language asked for: Tamil = everyday spoken Tamil in Tamil script, Telugu = everyday spoken Telugu in Telugu script (English words like
load, truck, rate, POD are fine in both); English = plain simple English. At most two short sentences, no greeting.`;

const SCHEMA = {
  type: 'object',
  properties: {
    can_answer: { type: 'boolean', description: 'true only when the trip facts answer the question' },
    answer: { type: 'string', description: 'The reply to send, in the requested language; empty when can_answer is false' },
  },
  required: ['can_answer', 'answer'],
  additionalProperties: false,
};

/* ------------------------------------------------------------------ typed requests */

/**
 * "English la venum", "Tamil la pesunga", "Telugu lo matladandi", "தமிழ்ல சொல்லுங்க", "తెలుగులో చెప్పండి" -> 'en' | 'ta' | 'te'; otherwise null.
 * Only short messages without a rate in them count, so "rate 45000, english ok" is still read as a rate.
 */
export function requestedLang(text) {
  const s = String(text || '').toLowerCase();
  if (!s.trim() || /\d{2,}/.test(s) || s.trim().split(/\s+/).length > 8) return null;
  const found = [
    /\b(english|inglish|engilish|englis|eng)\b|ஆங்கில|இங்கிலீஷ்|இங்கிலிஷ்|ఇంగ్లీష్/.test(s) && 'en',
    /\b(tamil|thamil|tamizh|thamizh|tamill)\b|தமிழ்|తమిళ్/.test(s) && 'ta',
    /\b(telugu|telegu|thelugu|telgu|telagu)\b|తెలుగు|தெலுங்கு/.test(s) && 'te',
  ].filter(Boolean);
  return found.length === 1 ? found[0] : null;
}

// "call pannunga", "phone pannunga", "kal pannunga", "call me", "கால் பண்ணுங்க", "koopidunga"
const WANTS_CALL =
  /\b(call|kal|kaal|phone|fone)\s*(pannunga|panunga|pannu|pannuga|pannungo|panna|pannalama|pandringala|seiyunga|seyyunga|me|back)\b|கால் பண்ண|போன் பண்ண|கூப்பிடுங்க|\bkoopi?dunga\b/i;
export const wantsCall = (text) => WANTS_CALL.test(String(text || ''));

// "marubadi anupunga", "send again", "details again", "திரும்ப அனுப்புங்க" (not when it carries a rate)
const WANTS_RESEND = /\b(again|marubadi|marupadi|thirumba|thirupi|resend|repeat)\b|மறுபடி|திரும்ப/i;
export const wantsResend = (text) => WANTS_RESEND.test(String(text || '')) && !/\d{3,}/.test(String(text || ''));

const REQUEST_SCHEMA = {
  type: 'object',
  properties: {
    intent: {
      type: 'string',
      enum: ['change_language', 'call_me', 'resend', 'question', 'other'],
      description:
        'change_language = wants the chat in another language; call_me = wants a phone call or to talk to a person; resend = wants the details or the last message again; question = asks for information; other = anything else',
    },
    language: { type: 'string', enum: ['ta', 'en', 'te', ''], description: 'For change_language: ta (Tamil), en (English) or te (Telugu); otherwise empty' },
  },
  required: ['intent', 'language'],
  additionalProperties: false,
};

/**
 * What a transporter is asking for when neither the buttons nor the rules understood the message.
 * Returns { intent, language } or null (no LLM, or the call failed).
 */
export async function understandRequest(text) {
  if (!isLlmEnabled() || !String(text || '').trim()) return null;
  try {
    const out = await askLLM(
      `A transporter wrote this on WhatsApp to the company's transport desk (English, Tamil, Telugu, or either in English letters):\n"""\n${text}\n"""\nWhat are they asking for?`,
      REQUEST_SCHEMA,
      { system: SYSTEM, maxTokens: 300 }
    );
    return { intent: out.intent, language: out.language || '' };
  } catch (error) {
    logger.warn(`[agent:llm] Could not read a request: ${error.message}`);
    return null;
  }
}

/** Trip facts the agent may share with the transporter it is talking to. */
export function tripFacts(r, extra = {}) {
  return [
    `Requirement: ${r.requirement_no}`,
    `Route: ${r.fromName} to ${r.toName}${r.distance_km ? ` (about ${r.distance_km} km)` : ''}`,
    `Material: ${r.material}, ${Number(r.quantity_tonnes)} tonnes`,
    `Vehicle type needed: ${r.vehicleName}`,
    `Loading date: ${String(r.loading_date instanceof Date ? r.loading_date.toDateString() : r.loading_date).slice(0, 15)}`,
    extra.approvedRate ? `Their approved rate (all charges included): ${money(extra.approvedRate)}` : null,
    extra.vehicleNo ? `Booked vehicle: ${extra.vehicleNo}` : null,
    extra.stage ? `Where the trip is now: ${extra.stage}` : null,
  ]
    .filter(Boolean)
    .join('\n');
}

// "₹45,000", "Rs. 45000", "45000 rs", "45,000 rupees", "ரூ 45000"
const AMOUNT_RE = /(?:₹|\brs\.?|\binr\b|\brupees?\b|ரூ)\s*(\d[\d,]*(?:\.\d+)?)|(\d[\d,]*(?:\.\d+)?)\s*(?:\/-\s*)?(?:₹|rs\b|inr\b|rupees?\b|ரூ)/gi;
const toNumber = (s) => Number(String(s).replace(/,/g, ''));

/** True when every rupee amount in `answer` also appears (as a number) in `facts`. */
function amountsAreFacts(answer, facts) {
  const known = new Set([...String(facts).matchAll(/\d[\d,]*(?:\.\d+)?/g)].map((m) => toNumber(m[0])));
  for (const m of String(answer).matchAll(AMOUNT_RE)) {
    if (!known.has(toNumber(m[1] ?? m[2]))) return false;
  }
  return true;
}

/**
 * Returns { canAnswer, answer }. Without an LLM (or when the call fails) it never answers:
 * the caller sends the manager's number instead.
 */
export async function answerQuestion(question, facts, lang) {
  if (!isLlmEnabled()) return { canAnswer: false, answer: '' };
  try {
    const out = await askLLM(
      `Trip facts:\n${facts}\n\nThe transporter wrote:\n"""\n${question}\n"""\n\nReply language: ${LANG_NAME[lang] || 'English'}.`,
      SCHEMA,
      { system: SYSTEM, maxTokens: 600 }
    );
    const answer = String(out.answer || '').trim().slice(0, 600);
    // Never send a rupee amount that isn't in the facts (the model must not invent or promise money).
    if (answer && !amountsAreFacts(answer, facts)) {
      logger.warn('[agent:llm] Answer mentioned an amount that is not in the trip facts; passing the question to the manager.');
      return { canAnswer: false, answer: '' };
    }
    return { canAnswer: Boolean(out.can_answer) && Boolean(answer), answer };
  } catch (error) {
    logger.warn(`[agent:llm] Could not answer a question: ${error.message}`);
    return { canAnswer: false, answer: '' };
  }
}
