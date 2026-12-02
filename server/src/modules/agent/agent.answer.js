/**
 * Questions transporters ask on WhatsApp ("loading eppo?", "advance kidaikuma?", "where is the factory?").
 *
 *  - looksLikeQuestion: a quick check that works without an LLM
 *  - answerQuestion:    the LLM answers ONLY from the trip facts it is given; anything else
 *                       (payment terms, advance, exact address, ...) comes back as "can't answer",
 *                       and the agent then gives the manager's number from Settings > WhatsApp chat.
 */
import { isLlmEnabled } from './agent.config.js';
import { askLLM } from './agent.reader.js';
import { money } from './agent.messages.js';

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
Write the answer in the language asked for: Tamil = everyday spoken Tamil in Tamil script (English words like
load, truck, rate, POD are fine); English = plain simple English. At most two short sentences, no greeting.`;

const SCHEMA = {
  type: 'object',
  properties: {
    can_answer: { type: 'boolean', description: 'true only when the trip facts answer the question' },
    answer: { type: 'string', description: 'The reply to send, in the requested language; empty when can_answer is false' },
  },
  required: ['can_answer', 'answer'],
  additionalProperties: false,
};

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

/**
 * Returns { canAnswer, answer }. Without an LLM (or when the call fails) it never answers:
 * the caller sends the manager's number instead.
 */
export async function answerQuestion(question, facts, lang) {
  if (!isLlmEnabled()) return { canAnswer: false, answer: '' };
  try {
    const out = await askLLM(
      `Trip facts:\n${facts}\n\nThe transporter wrote:\n"""\n${question}\n"""\n\nReply language: ${lang === 'ta' ? 'Tamil' : 'English'}.`,
      SCHEMA,
      { system: SYSTEM, maxTokens: 600 }
    );
    const answer = String(out.answer || '').trim().slice(0, 600);
    return { canAnswer: Boolean(out.can_answer) && Boolean(answer), answer };
  } catch (error) {
    console.warn(`[agent:llm] Could not answer a question: ${error.message}`);
    return { canAnswer: false, answer: '' };
  }
}
