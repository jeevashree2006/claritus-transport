/**
 * Every WhatsApp message the AI agent sends, in Tamil (ta) and English (en), with the buttons or the
 * list that go under it.
 *
 * Written for transporters and drivers, many of them 40-50 years old: short, friendly, spoken words,
 * one question per message, and a button for every usual answer (typing still works).
 *
 *   say('enquiry', 'ta', r, name)  ->  { body, params, interactive }
 *     body         the text (also used for test mode and plain-text fallbacks)
 *     params       body variables of the approved template with the same name (only for template kinds)
 *     interactive  { buttons: [{ id, title }] } or { list: { button, title, rows: [{ id, title, description }] } }
 *
 * WhatsApp limits: at most 3 buttons (title up to 20 characters), a list holds up to 10 rows (24 characters).
 * Button ids are stable; taps are matched by id, or by title when they come from a template's quick reply.
 * Template texts for Meta: docs/whatsapp-templates.md (keep the button titles identical).
 */

export const LANGS = Object.freeze(['ta', 'en']);
export const DEFAULT_LANG = 'en'; // used for a transporter who never chose a language

/* ------------------------------------------------------------------ formatting */

const MONTHS = {
  ta: ['ஜனவரி', 'பிப்ரவரி', 'மார்ச்', 'ஏப்ரல்', 'மே', 'ஜூன்', 'ஜூலை', 'ஆகஸ்ட்', 'செப்டம்பர்', 'அக்டோபர்', 'நவம்பர்', 'டிசம்பர்'],
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
};
const DAYS = {
  ta: ['ஞாயிறு', 'திங்கள்', 'செவ்வாய்', 'புதன்', 'வியாழன்', 'வெள்ளி', 'சனி'],
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
};
// Tamil names of the cities in the locations list; anything else is shown as stored.
const PLACES_TA = {
  chennai: 'சென்னை',
  bengaluru: 'பெங்களூரு',
  bangalore: 'பெங்களூரு',
  hosur: 'ஓசூர்',
  coimbatore: 'கோயம்புத்தூர்',
  madurai: 'மதுரை',
  kochi: 'கொச்சி',
  hyderabad: 'ஹைதராபாத்',
  visakhapatnam: 'விசாகப்பட்டினம்',
  mumbai: 'மும்பை',
  pune: 'புனே',
};

const pad2 = (n) => String(n).padStart(2, '0');
/** DATE columns arrive as Date objects at local midnight, or as 'YYYY-MM-DD' strings. */
const asDate = (d) => (d instanceof Date ? d : new Date(`${String(d).slice(0, 10)}T00:00:00`));
export const isoDate = (d) => {
  const x = asDate(d);
  return `${x.getFullYear()}-${pad2(x.getMonth() + 1)}-${pad2(x.getDate())}`;
};

export const place = (name, lang) => (lang === 'ta' && PLACES_TA[String(name).trim().toLowerCase()]) || name;
export const route = (r, lang) => `${place(r.fromName, lang)} → ${place(r.toName, lang)}`;
export const day = (d, lang) => {
  const x = asDate(d);
  return lang === 'ta'
    ? `${DAYS.ta[x.getDay()]}, ${x.getDate()} ${MONTHS.ta[x.getMonth()]}`
    : `${DAYS.en[x.getDay()]}, ${x.getDate()} ${MONTHS.en[x.getMonth()]}`;
};
export const money = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
const km = (r, lang) => (r.distance_km ? `${r.distance_km} ${lang === 'ta' ? 'கி.மீ' : 'km'}` : lang === 'ta' ? 'தூரம் பின்னர்' : 'distance to be confirmed');
const qty = (r, lang) => `${Number(r.quantity_tonnes).toLocaleString('en-IN', { maximumFractionDigits: 2 })} ${lang === 'ta' ? 'டன்' : 'tonnes'}`;

/**
 * '6:00 am' / 'காலை 6 மணி' for a Date or 'YYYY-MM-DD HH:MM[:SS]'. Reporting times are stored as wall-clock
 * DATETIME and the pool reads DATETIME as UTC (timezone 'Z'), so a Date's UTC fields are the wall-clock time.
 */
export function clock(value, lang) {
  const s = value instanceof Date ? `${pad2(value.getUTCHours())}:${pad2(value.getUTCMinutes())}` : String(value).slice(11, 16);
  const [h, m] = s.split(':').map(Number);
  if (lang === 'ta') {
    const part = h < 12 ? 'காலை' : h < 16 ? 'மதியம்' : h < 19 ? 'சாயங்காலம்' : 'ராத்திரி';
    const h12 = h % 12 || 12;
    return `${part} ${h12}${m ? `:${pad2(m)}` : ''} மணி`;
  }
  return `${h % 12 || 12}${m ? `:${pad2(m)}` : ''} ${h < 12 ? 'am' : 'pm'}`;
}

/** Short first name for the greeting: the contact person if there is one, else the company name. */
export const greetName = (t) => String(t?.contact_person || t?.name || '').trim().split(/\s+/)[0] || '';

/* ------------------------------------------------------------------ buttons */

/** Fixed buttons. Titles must stay within 20 characters (WhatsApp limit). */
export const BUTTONS = Object.freeze({
  lang_ta: { ta: 'தமிழ்', en: 'தமிழ்' },
  lang_en: { ta: 'English', en: 'English' },
  avail_yes: { ta: '✅ வண்டி இருக்கு', en: '✅ Truck available' },
  avail_no: { ta: '❌ வண்டி இல்ல', en: '❌ No truck' },
  skip_load: { ta: '🙅 இந்த லோடு வேணாம்', en: '🙅 Skip this load' },
  call_me: { ta: '📞 கால் பண்ணுங்க', en: '📞 Call me' },
  rate_other: { ta: '✏️ வேற ரேட்', en: '✏️ Other rate' },
  amt_change: { ta: '✏️ இல்ல, மாத்தறேன்', en: '✏️ No, change it' },
  driver_me: { ta: '🙋 நானே ஓட்டறேன்', en: "🙋 I'm driving" },
  driver_other: { ta: '👤 வேற டிரைவர்', en: '👤 Another driver' },
  time_6: { ta: '🌅 காலை 6 மணி', en: '🌅 6 AM' },
  time_9: { ta: '☀️ காலை 9 மணி', en: '☀️ 9 AM' },
  time_other: { ta: '🕑 வேற டைம்', en: '🕑 Other time' },
  confirm_ok: { ta: '✅ சரி', en: '✅ Correct' },
  confirm_change: { ta: '✏️ மாத்தணும்', en: '✏️ Change' },
  pod_now: { ta: '📸 இப்போ அனுப்பறேன்', en: '📸 Sending now' },
  pod_tomorrow: { ta: '🕘 நாளைக்கு தரேன்', en: '🕘 Tomorrow' },
  pod_again: { ta: '📸 மறுபடி அனுப்பறேன்', en: '📸 Send again' },
});

const btn = (id, lang) => ({ id, title: BUTTONS[id][lang] || BUTTONS[id].en });
const buttons = (lang, ...ids) => ({ buttons: ids.map((id) => btn(id, lang)) });

/** Letters, vowel signs and digits only: how a typed or tapped answer is compared with a button title. */
export const plain = (s) =>
  String(s || '')
    .normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

/* ------------------------------------------------------------------ messages */

const M = {
  /** First message to a transporter we haven't asked yet. Bilingual on purpose. Template (no variables). */
  language: {
    template: true,
    body: () =>
      'வணக்கம் 🙏 Claritas Recyclers-ல இருந்து பேசறோம்.\nஎந்த மொழியில பேசலாம்?\n\nHello 🙏 This is Claritas Recyclers.\nWhich language do you prefer?',
    params: () => [],
    interactive: () => ({ buttons: [btn('lang_ta', 'ta'), btn('lang_en', 'en')] }),
  },

  enquiry: {
    template: true,
    body: (lang, r, name) =>
      lang === 'ta'
        ? `வணக்கம் ${name} 🙏\nபுது லோடு இருக்கு 🚛\n\n📍 ${route(r, 'ta')} (${km(r, 'ta')})\n📦 ${r.material} · ${qty(r, 'ta')}\n🚚 ${r.vehicleName}\n📅 ${day(r.loading_date, 'ta')}\n🔖 ${r.requirement_no}\n\nவண்டி கிடைக்குமா?`
        : `Hello ${name} 🙏\nNew load ready 🚛\n\n📍 ${route(r, 'en')} (${km(r, 'en')})\n📦 ${r.material} · ${qty(r, 'en')}\n🚚 ${r.vehicleName}\n📅 ${day(r.loading_date, 'en')}\n🔖 ${r.requirement_no}\n\nIs a truck available?`,
    params: (lang, r) => [r.requirement_no, route(r, lang), km(r, lang), r.material, qty(r, lang), r.vehicleName, day(r.loading_date, lang)],
    interactive: (lang) => buttons(lang, 'avail_yes', 'avail_no', 'call_me'),
  },

  reminder: {
    template: true,
    body: (lang, r) =>
      lang === 'ta'
        ? `${route(r, 'ta')} லோடுக்கு (${day(r.loading_date, 'ta')}) இன்னும் உங்க பதில் வரல 🙂\nவண்டி இருக்கா?`
        : `We're still waiting for your answer for ${route(r, 'en')} (${day(r.loading_date, 'en')}) 🙂\nDo you have a truck?`,
    params: (lang, r) => [r.requirement_no, route(r, lang), day(r.loading_date, lang)],
    interactive: (lang) => buttons(lang, 'avail_yes', 'skip_load', 'call_me'),
  },

  /**
   * Rate question. Past rates on the route are never shown or suggested: they are other
   * transporters' agreed rates and would anchor bids. (Route history is only used inside the
   * agent, to ask before saving a very high rate.) Taps on old rate lists still work.
   */
  rateAsk: {
    body: (lang) =>
      lang === 'ta'
        ? 'சூப்பர் 👍 உங்க மொத்த ரேட் என்ன?\nடைப் பண்ணுங்க (உதா: 45000)'
        : "Great 👍 What's your total rate?\nPlease type it (e.g. 45000)",
    interactive: () => null,
  },

  rateType: {
    body: (lang) => (lang === 'ta' ? 'சரி, உங்க மொத்த ரேட்டை டைப் பண்ணுங்க ✍️\n(உதா: 45000)' : 'OK, please type your total rate ✍️\n(e.g. 45000)'),
  },

  quoteReceived: {
    body: (lang, r, amount) =>
      lang === 'ta'
        ? `நன்றி 🙏 ${money(amount)} குறிச்சுக்கிட்டோம்.\nஓகே ஆனதும் உடனே சொல்றோம்.`
        : `Thank you 🙏 Noted ${money(amount)}.\nWe'll tell you as soon as it's confirmed.`,
  },

  /** "56" for a full trip is almost certainly ₹56,000: ask instead of guessing. */
  confirmAmount: {
    body: (lang, r, amount) => (lang === 'ta' ? `${amount}-னா ${money(amount * 1000)} தானே?` : `${amount} means ${money(amount * 1000)}, right?`),
    interactive: (lang, r, amount) => ({
      buttons: [
        { id: `amt_yes_${amount * 1000}`, title: `👍 ${lang === 'ta' ? 'ஆமா' : 'Yes'}, ${money(amount * 1000)}` },
        btn('amt_change', lang),
      ],
    }),
  },

  /** An amount far above the usual rate for this route: ask before saving it. */
  confirmHigh: {
    body: (lang, r, amount) =>
      lang === 'ta'
        ? `${money(amount)} இந்த லோடுக்கு ரொம்ப அதிகமா இருக்கு 🤔
சரியான ரேட் தானா?`
        : `${money(amount)} looks very high for this load 🤔
Is that the right rate?`,
    interactive: (lang, r, amount) => ({
      buttons: [{ id: `amt_yes_${amount}`, title: lang === 'ta' ? '👍 ஆமா, சரி' : '👍 Yes, correct' }, btn('amt_change', lang)],
    }),
  },

  declined: {
    body: (lang) => (lang === 'ta' ? 'சரி, பரவாயில்ல 🙏\nஅடுத்த லோடுக்கு கூப்பிடறோம்.' : 'OK, no problem 🙏\nWe will ask you for the next load.'),
  },

  notPicked: {
    body: (lang, r) =>
      lang === 'ta'
        ? `${route(r, 'ta')} (${day(r.loading_date, 'ta')}) லோடுக்கு இந்த தடவை வேற வண்டி எடுத்துட்டோம்.\nஉங்க ரேட்டுக்கு நன்றி, அடுத்த லோடுக்கு கூப்பிடறோம் 🙏`
        : `For ${route(r, 'en')} (${day(r.loading_date, 'en')}) we went with another truck this time.\nThanks for your rate, we'll ask you for the next load 🙏`,
  },

  /** Rate approved: the first question of the truck details. Template. */
  trip_request: {
    template: true,
    body: (lang, r, rate, again = false) =>
      lang === 'ta'
        ? `${again ? 'ஞாபகப்படுத்தல் 🙂\n' : 'நல்ல செய்தி 🎉 '}உங்க ${money(rate)} ஓகே ஆயிடுச்சு!\n${route(r, 'ta')}, ${day(r.loading_date, 'ta')}\n🔖 ${r.requirement_no}\n\nவண்டி நம்பர் அனுப்புங்க\n(உதா: TN 70 AB 4521)`
        : `${again ? 'Reminder 🙂\n' : 'Good news 🎉 '}Your rate of ${money(rate)} is confirmed!\n${route(r, 'en')}, ${day(r.loading_date, 'en')}\n🔖 ${r.requirement_no}\n\nPlease send the truck number\n(e.g. TN 70 AB 4521)`,
    params: (lang, r, rate) => [r.requirement_no, route(r, lang), money(rate), day(r.loading_date, lang)],
    interactive: (lang) => buttons(lang, 'call_me'),
  },

  askVehicle: {
    body: (lang) => (lang === 'ta' ? 'வண்டி நம்பர் அனுப்புங்க 🚚\n(உதா: TN 70 AB 4521)' : 'Please send the truck number 🚚\n(e.g. TN 70 AB 4521)'),
  },
  askDriver: {
    body: (lang) => (lang === 'ta' ? 'டிரைவர் யாரு?' : 'Who is driving?'),
    interactive: (lang) => buttons(lang, 'driver_me', 'driver_other'),
  },
  askDriverDetails: {
    body: (lang) =>
      lang === 'ta' ? 'டிரைவர் பேரும் போன் நம்பரும் அனுப்புங்க\n(உதா: ரவி 98765 43210)' : "Please send the driver's name and phone number\n(e.g. Ravi 98765 43210)",
  },
  /** "Another driver": the name first, then the number (one question at a time). */
  askDriverName: {
    body: (lang) => (lang === 'ta' ? 'டிரைவர் பேர் என்ன? 👤\n(உதா: ரவி)' : "What is the driver's name? 👤\n(e.g. Ravi)"),
  },
  askDriverPhone: {
    body: (lang, r, name) =>
      lang === 'ta'
        ? `${name ? `${name} ` : 'டிரைவர் '}போன் நம்பர் அனுப்புங்க 📞\n(10 இலக்க மொபைல் நம்பர், உதா: 98765 43210)`
        : `Please send ${name ? `${name}'s` : "the driver's"} phone number 📞\n(10-digit mobile number, e.g. 98765 43210)`,
  },
  /** The name step got something that isn't a name. */
  askDriverNameAgain: {
    body: (lang) =>
      lang === 'ta' ? 'டிரைவர் பேர் மட்டும் அனுப்புங்க 🙏\n(உதா: ரவி)' : "Please send only the driver's name 🙏\n(e.g. Ravi)",
  },
  /** The number step got something that isn't a valid 10-digit mobile number. */
  askDriverPhoneAgain: {
    body: (lang) =>
      lang === 'ta'
        ? 'அந்த நம்பர் சரியா இல்ல 🙏 10 இலக்க மொபைல் நம்பர் அனுப்புங்க\n(உதா: 98765 43210)'
        : "That doesn't look like a mobile number 🙏 Please send the 10-digit number\n(e.g. 98765 43210)",
  },
  /** "I'm driving" but we have no valid mobile number for them. */
  askDriverMobile: {
    body: (lang) =>
      lang === 'ta' ? 'சரி 👍 உங்க மொபைல் நம்பர் அனுப்புங்க\n(உதா: 98765 43210)' : 'OK 👍 Please send your mobile number\n(e.g. 98765 43210)',
  },
  askTime: {
    body: (lang, r) =>
      lang === 'ta'
        ? `லோடிங்குக்கு (${day(r.loading_date, 'ta')}) எத்தனை மணிக்கு வருவீங்க?`
        : `What time will you reach for loading (${day(r.loading_date, 'en')})?`,
    interactive: (lang) => buttons(lang, 'time_6', 'time_9', 'time_other'),
  },
  askTimeType: {
    body: (lang) => (lang === 'ta' ? 'எத்தனை மணிக்குனு டைப் பண்ணுங்க\n(உதா: காலை 7.30)' : 'Please type the time\n(e.g. 7:30 am)'),
  },
  confirmTrip: {
    body: (lang, r, c) =>
      lang === 'ta'
        ? `சரியா பாருங்க 👇\n\n🚚 ${c.vehicle_no}\n👤 ${c.driver_name} · ${c.driver_mobile}\n⏰ ${day(r.loading_date, 'ta')}, ${clock(c.reporting_at, 'ta')}\n📍 ${route(r, 'ta')}`
        : `Please check 👇\n\n🚚 ${c.vehicle_no}\n👤 ${c.driver_name} · ${c.driver_mobile}\n⏰ ${day(r.loading_date, 'en')}, ${clock(c.reporting_at, 'en')}\n📍 ${route(r, 'en')}`,
    interactive: (lang) => buttons(lang, 'confirm_ok', 'confirm_change'),
  },
  changeTrip: {
    body: (lang) => (lang === 'ta' ? 'சரி, மறுபடி சொல்லுங்க 🙂\nவண்டி நம்பர் என்ன?' : "OK, let's do it again 🙂\nWhat is the truck number?"),
  },
  bookingConfirmed: {
    body: (lang, r) =>
      lang === 'ta'
        ? `புக்கிங் கன்ஃபார்ம் ✅\n${route(r, 'ta')}, ${day(r.loading_date, 'ta')}\nநல்லபடியா போயிட்டு வாங்க 🙏`
        : `Booking confirmed ✅\n${route(r, 'en')}, ${day(r.loading_date, 'en')}\nHave a safe trip 🙏`,
  },

  pod_request: {
    template: true,
    body: (lang, r, again = false) =>
      lang === 'ta'
        ? `${again ? 'ஞாபகப்படுத்தல் 🙂\n' : ''}டெலிவரி ஆயிடுச்சா? 📦\n${route(r, 'ta')} · ${r.requirement_no}\n\nகையெழுத்து, சீல் போட்ட ரிசீவ்டு காப்பியை போட்டோ எடுத்து இங்கயே அனுப்புங்க 📸`
        : `${again ? 'Reminder 🙂\n' : ''}Is the delivery done? 📦\n${route(r, 'en')} · ${r.requirement_no}\n\nPlease take a photo of the signed and stamped received copy and send it here 📸`,
    params: (lang, r) => [r.requirement_no, route(r, lang)],
    interactive: (lang) => buttons(lang, 'pod_now', 'pod_tomorrow'),
  },
  podSendHere: {
    body: (lang) => (lang === 'ta' ? 'சரி 👍 போட்டோ இங்கயே அனுப்புங்க 📸' : 'OK 👍 Please send the photo here 📸'),
  },
  podTomorrow: {
    body: (lang) => (lang === 'ta' ? 'சரி, நாளைக்கு அனுப்புங்க 🙏' : 'OK, please send it tomorrow 🙏'),
  },
  podReceived: {
    body: (lang) => (lang === 'ta' ? 'போட்டோ வந்துடுச்சு 👍\nசெக் பண்ணிட்டு சொல்றோம்.' : 'Got the photo 👍\nWe will check it and tell you.'),
  },
  podRejected: {
    template: true, // own template, so the transporter is told the POD was rejected and why
    body: (lang, r, note) =>
      lang === 'ta'
        ? `உங்க POD நிராகரிக்கப்பட்டது ❌${note ? `\nகாரணம்: ${note}` : ''}\n${route(r, 'ta')} · ${r.requirement_no}\nசரியான POD-ஐ மறுபடி அனுப்புங்க (சீல், கையெழுத்து தெளிவா தெரியணும்) 📸`
        : `Your POD was rejected ❌${note ? `\nReason: ${note}` : ''}\n${route(r, 'en')} · ${r.requirement_no}\nPlease upload the correct POD again (stamp and signature clearly visible) 📸`,
    // Template variables can't be empty or contain line breaks.
    params: (lang, r, note) => [
      r.requirement_no,
      route(r, lang),
      String(note || '').replace(/\s+/g, ' ').trim().slice(0, 300) || (lang === 'ta' ? 'தெளிவா தெரியல' : 'it was not clear'),
    ],
    interactive: (lang) => buttons(lang, 'pod_again', 'call_me'),
  },
  podVerified: {
    body: (lang) => (lang === 'ta' ? 'POD ஓகே ✅\nஃபைனல் அப்ரூவல் ஆனதும் பேமெண்ட் வரும் 🙏' : 'POD approved ✅\nPayment follows after the final approval 🙏'),
  },
  podWrongType: {
    body: (lang) => (lang === 'ta' ? 'போட்டோ (JPG/PNG) இல்லனா PDF-ஆ அனுப்புங்க 🙏' : 'Please send a photo (JPG/PNG) or a PDF 🙏'),
  },
  podTooLarge: {
    body: (lang) => (lang === 'ta' ? 'ஃபைல் 8 MB-க்கு மேல இருக்கு. சின்ன போட்டோ அனுப்புங்க 🙏' : 'The file is bigger than 8 MB. Please send a smaller photo 🙏'),
  },

  /** They asked (typed) for the other language: confirm, then the last question is sent again in it. */
  langSwitched: {
    body: (lang) => (lang === 'ta' ? 'சரி 👍 இனிமே தமிழ்ல பேசறோம்.' : "Sure 👍 I'll continue in English."),
  },

  /** A reply we couldn't understand: show the same buttons again (sent once per step). */
  nudge: {
    body: (lang) => (lang === 'ta' ? 'புரியல 🙏 கீழ ஒண்ணு தொடுங்க, இல்லனா டைப் பண்ணுங்க.' : "Sorry, I didn't get that 🙏 Tap one below, or type it."),
    interactive: (lang, ids) => (ids?.length ? buttons(lang, ...ids) : null),
  },

  /** A question the agent answered from the trip details. */
  answer: { body: (lang, text) => text },

  /** A question the agent can't answer, or "Call me": who to call (Settings > WhatsApp chat). */
  manager: {
    body: (lang, name, phone) =>
      phone
        ? lang === 'ta'
          ? `இதுக்கு நம்ம ${name} கிட்ட பேசுங்க 📞\n${phone}`
          : `Please talk to our ${name} for this 📞\n${phone}`
        : lang === 'ta'
          ? 'நம்ம ஆளு உங்களுக்கு சீக்கிரம் கால் பண்ணுவாங்க 📞'
          : 'Our team will call you soon 📞',
  },
};

/** Which template a message kind uses when the 24-hour chat window is closed (null = none). */
export const templateKindOf = (key) => (M[key]?.template ? M[key].templateKind || key : null);

/**
 * Builds one message: say('enquiry', 'ta', r, 'Murugan').
 * `lang` is 'ta' or 'en' ('language' is bilingual and ignores it).
 */
export function say(key, lang, ...args) {
  const def = M[key];
  if (!def) throw new Error(`[agent] Unknown message "${key}"`);
  const l = LANGS.includes(lang) ? lang : DEFAULT_LANG;
  return {
    body: def.body(l, ...args),
    params: def.params ? def.params(l, ...args) : null,
    interactive: def.interactive ? def.interactive(l, ...args) || null : null,
  };
}

/** Titles of a message's buttons or list rows, for the screen and for matching taps. */
export function choicesOf(interactive) {
  if (!interactive) return [];
  if (interactive.buttons) return interactive.buttons;
  if (interactive.list) return interactive.list.rows;
  return [];
}
