/**
 * AI agent settings, read from server/.env (already loaded by src/config/env.js).
 * Kept inside this module so the shared config file doesn't change.
 *
 * Every key is optional:
 *  - without WHATSAPP_ACCESS_TOKEN / WHATSAPP_PHONE_NUMBER_ID the agent runs in TEST MODE
 *    (messages are logged and stored, nothing goes to WhatsApp; replies can be simulated on screen)
 *  - replies are read by an LLM through OPENROUTER_API_KEY (preferred) or ANTHROPIC_API_KEY;
 *    with neither key they are read with simple built-in rules
 */
import '../../config/env.js';

const str = (key, fallback = '') => (process.env[key] || '').trim() || fallback;
const int = (key, fallback) => {
  const n = Number(process.env[key]);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

export const agentConfig = {
  whatsapp: {
    accessToken: str('WHATSAPP_ACCESS_TOKEN'),
    phoneNumberId: str('WHATSAPP_PHONE_NUMBER_ID'),
    apiVersion: str('WHATSAPP_API_VERSION', 'v21.0'),
    countryCode: str('WHATSAPP_COUNTRY_CODE', '91'),
    templateLanguage: str('WHATSAPP_TEMPLATE_LANGUAGE', 'en'),
    // Approved templates for messages sent outside WhatsApp's 24-hour reply window. Transporters get two before a trip,
    // `language` and `enquiry`; everything else until the delivery is a normal chat message. Each template is
    // registered in Meta in Tamil (ta) and English (en) under the same name, with the same quick-reply
    // buttons as the chat sends (see docs/whatsapp-templates.md). `language` is the bilingual first question.
    templates: {
      language: str('WHATSAPP_TEMPLATE_LANGUAGE_SELECT', 'transport_language_select'),
      enquiry: str('WHATSAPP_TEMPLATE_ENQUIRY', 'transport_enquiry'),
      pod_request: str('WHATSAPP_TEMPLATE_POD_REQUEST', 'transport_pod_request'),
      pod_rejected: str('WHATSAPP_TEMPLATE_POD_REJECTED', 'transport_pod_rejected'),
      daily_report: str('WHATSAPP_TEMPLATE_DAILY_REPORT', 'daily_requirements_report'), // English, PDF in its header
    },
    webhookVerifyToken: str('WHATSAPP_WEBHOOK_VERIFY_TOKEN'),
    appSecret: str('WHATSAPP_APP_SECRET'),
  },

  llm: {
    apiKey: str('ANTHROPIC_API_KEY'),
    model: str('AGENT_LLM_MODEL', 'claude-opus-5-5'),
  },

  // OpenRouter (https://openrouter.ai). When OPENROUTER_API_KEY is set it is used instead of ANTHROPIC_API_KEY.
  openRouter: {
    apiKey: str('OPENROUTER_API_KEY'),
    model: str('OPENROUTER_MODEL', 'anthropic/claude-opus-5.5'),
  },

  // Questions the agent can't answer from the enquiry's details are sent to this person.
  // DUMMY number for now - set AGENT_MANAGER_MOBILE in server/.env to the real one.
  manager: {
    name: str('AGENT_MANAGER_NAME', 'our transport manager'),
    mobile: str('AGENT_MANAGER_MOBILE', '+91 90000 00000'),
  },

  // A total below this is never saved as a quotation.
  minQuoteAmount: int('AGENT_MIN_QUOTE_AMOUNT', 1000),
  // yes: ask the transporter to confirm the vehicle and driver details before booking; otherwise book as soon as they are all in.
  confirmTripDetails: String(process.env.AGENT_CONFIRM_TRIP_DETAILS || '').trim().toLowerCase() === 'yes',

  // A quote above the "too high" limit is flagged too: the transporter is asked to confirm it.
  // Limit = highest past approved rate on the route x highQuoteFactor; with no history, distance x maxRatePerKm.
  highQuoteFactor: Number(process.env.AGENT_HIGH_QUOTE_FACTOR) || 2,
  maxRatePerKm: int('AGENT_MAX_RATE_PER_KM', 250),

  // Quotations are saved automatically (requirement moves to Rate approval) as soon as every
  // transporter has answered, or this many minutes after the enquiry - whichever comes first.
  quoteWindowMinutes: int('AGENT_QUOTE_WINDOW_MINUTES', 60),

  // No reply after this many minutes -> reminder; at most `maxReminders` reminders per transporter.
  // The same for someone who said "truck available" but hasn't sent every detail.
  reminderAfterMinutes: int('AGENT_REMINDER_AFTER_MINUTES', 15),
  // Automatic enquiry reminders go only between these hours, India time ("0-24" = any time).
  reminderHours: /^\d{1,2}-\d{1,2}$/.test(process.env.AGENT_REMINDER_HOURS || '') ? process.env.AGENT_REMINDER_HOURS.split('-').map(Number) : [9, 19],
  // After a rate is approved: no vehicle/driver details after this many minutes -> reminder (same max).
  tripReminderAfterMinutes: int('AGENT_TRIP_REMINDER_AFTER_MINUTES', 60),
  // The vehicle is booked this many minutes after the transporter has sent every detail (vehicle, driver,
  // time), so the team can still look at it. 0 = book at once.
  autoBookDelayMinutes: int('AGENT_AUTO_BOOK_DELAY_MINUTES', 20),
  maxReminders: int('AGENT_MAX_REMINDERS', 2),
  workerIntervalSeconds: Math.max(int('AGENT_WORKER_INTERVAL_SECONDS', 5), 2),
  // AGENT_WORKER=off: this server never sends WhatsApp or runs the agent's background steps.
  // For a second copy that shares another server's database: that server's worker does it all.
  workerEnabled: String(process.env.AGENT_WORKER || 'on').toLowerCase() !== 'off',
};

export const isWhatsAppTestMode = () => !agentConfig.whatsapp.accessToken || !agentConfig.whatsapp.phoneNumberId;
/** Which service reads the replies: 'openrouter', 'anthropic', or null (built-in rules). */
export const llmProvider = () => (agentConfig.openRouter.apiKey ? 'openrouter' : agentConfig.llm.apiKey ? 'anthropic' : null);
export const isLlmEnabled = () => llmProvider() !== null;
/** Short name for the screen, e.g. "claude-opus-5.5 via OpenRouter" or "claude-opus-5-5"; null = built-in rules. */
export const llmShortLabel = () =>
  llmProvider() === 'openrouter'
    ? `${agentConfig.openRouter.model.split('/').pop()} via OpenRouter`
    : llmProvider() === 'anthropic'
      ? agentConfig.llm.model
      : null;
/** e.g. "OpenRouter (anthropic/claude-opus-5.5)" - for logs. */
export const llmLabel = () =>
  llmProvider() === 'openrouter'
    ? `OpenRouter (${agentConfig.openRouter.model})`
    : llmProvider() === 'anthropic'
      ? `Claude (${agentConfig.llm.model})`
      : 'built-in rules';
