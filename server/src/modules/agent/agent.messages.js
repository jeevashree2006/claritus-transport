/**
 * Every WhatsApp message the AI agent sends, in Tamil (ta), English (en) and Telugu (te), with the buttons or the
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

export const LANGS = Object.freeze(['ta', 'en', 'te']);
export const LANG_NAME = Object.freeze({ ta: 'Tamil', en: 'English', te: 'Telugu' });

/** The text for a language, English when a language has none: pick(lang, { ta, en, te }). */
const pick = (lang, texts) => texts[lang] ?? texts.en;
export const DEFAULT_LANG = 'en'; // used for a transporter who never chose a language

/* ------------------------------------------------------------------ formatting */

const MONTHS = {
  ta: ['ஜனவரி', 'பிப்ரவரி', 'மார்ச்', 'ஏப்ரல்', 'மே', 'ஜூன்', 'ஜூலை', 'ஆகஸ்ட்', 'செப்டம்பர்', 'அக்டோபர்', 'நவம்பர்', 'டிசம்பர்'],
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  te: ['జనవరి', 'ఫిబ్రవరి', 'మార్చి', 'ఏప్రిల్', 'మే', 'జూన్', 'జూలై', 'ఆగస్టు', 'సెప్టెంబర్', 'అక్టోబర్', 'నవంబర్', 'డిసెంబర్'],
};
const DAYS = {
  ta: ['ஞாயிறு', 'திங்கள்', 'செவ்வாய்', 'புதன்', 'வியாழன்', 'வெள்ளி', 'சனி'],
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  te: ['ఆదివారం', 'సోమవారం', 'మంగళవారం', 'బుధవారం', 'గురువారం', 'శుక్రవారం', 'శనివారం'],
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
  tirunelveli: 'திருநெல்வேலி',
  kerala: 'கேரளா',
  'electronic city (blr)': 'எலக்ட்ரானிக் சிட்டி (BLR)',
  'hoskote (blr)': 'ஹோஸ்கோட் (BLR)',
  'nelamangala (blr)': 'நெலமங்களா (BLR)',
};

// Telugu names of the same cities.
const PLACES_TE = {
  chennai: 'చెన్నై',
  bengaluru: 'బెంగళూరు',
  bangalore: 'బెంగళూరు',
  hosur: 'హోసూర్',
  coimbatore: 'కోయంబత్తూరు',
  madurai: 'మదురై',
  kochi: 'కొచ్చి',
  hyderabad: 'హైదరాబాద్',
  visakhapatnam: 'విశాఖపట్నం',
  mumbai: 'ముంబై',
  pune: 'పూణే',
  tirunelveli: 'తిరునెల్వేలి',
  kerala: 'కేరళ',
  'electronic city (blr)': 'ఎలక్ట్రానిక్ సిటీ (BLR)',
  'hoskote (blr)': 'హోస్కోటే (BLR)',
  'nelamangala (blr)': 'నెలమంగళ (BLR)',
};

const pad2 = (n) => String(n).padStart(2, '0');
/** DATE columns arrive as Date objects at local midnight, or as 'YYYY-MM-DD' strings. */
const asDate = (d) => (d instanceof Date ? d : new Date(`${String(d).slice(0, 10)}T00:00:00`));
export const isoDate = (d) => {
  const x = asDate(d);
  return `${x.getFullYear()}-${pad2(x.getMonth() + 1)}-${pad2(x.getDate())}`;
};

export const place = (name, lang) => {
  const key = String(name).trim().toLowerCase();
  return (lang === 'ta' && PLACES_TA[key]) || (lang === 'te' && PLACES_TE[key]) || name;
};
export const route = (r, lang) => `${place(r.fromName, lang)} → ${place(r.toName, lang)}`;
export const day = (d, lang) => {
  const x = asDate(d);
  const l = DAYS[lang] ? lang : 'en';
  return `${DAYS[l][x.getDay()]}, ${x.getDate()} ${MONTHS[l][x.getMonth()]}`;
};
export const money = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
const km = (r, lang) =>
  r.distance_km
    ? `${r.distance_km} ${pick(lang, { ta: 'கி.மீ', en: 'km', te: 'కి.మీ' })}`
    : pick(lang, { ta: 'தூரம் பின்னர்', en: 'distance to be confirmed', te: 'దూరం తర్వాత చెబుతాం' });
const qty = (r, lang) => `${Number(r.quantity_tonnes).toLocaleString('en-IN', { maximumFractionDigits: 2 })} ${pick(lang, { ta: 'டன்', en: 'tonnes', te: 'టన్నులు' })}`;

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
  if (lang === 'te') {
    const part = h < 12 ? 'ఉదయం' : h < 16 ? 'మధ్యాహ్నం' : h < 19 ? 'సాయంత్రం' : 'రాత్రి';
    return `${part} ${h % 12 || 12}${m ? `:${pad2(m)}` : ''} గంటలు`;
  }
  return `${h % 12 || 12}${m ? `:${pad2(m)}` : ''} ${h < 12 ? 'am' : 'pm'}`;
}

/** Short first name for the greeting: the contact person if there is one, else the company name. */
export const greetName = (t) => String(t?.contact_person || t?.name || '').trim().split(/\s+/)[0] || '';

/* ------------------------------------------------------------------ buttons */

/** Fixed buttons. Titles must stay within 20 characters (WhatsApp limit). */
export const BUTTONS = Object.freeze({
  lang_ta: { ta: 'தமிழ்', en: 'தமிழ்', te: 'தமிழ்' },
  lang_te: { ta: 'తెలుగు', en: 'తెలుగు', te: 'తెలుగు' },
  lang_en: { ta: 'English', en: 'English', te: 'English' },
  avail_yes: { ta: '✅ வண்டி இருக்கு', en: '✅ Truck available', te: '✅ వాహనం ఉంది' },
  avail_no: { ta: '❌ வண்டி இல்ல', en: '❌ No truck', te: '❌ వాహనం లేదు' },
  skip_load: { ta: '🙅 இந்த லோடு வேணாம்', en: '🙅 Skip this load', te: '🙅 ఈ లోడ్ వద్దు' },
  call_me: { ta: '📞 கால் பண்ணுங்க', en: '📞 Call me', te: '📞 కాల్ చేయండి' },
  rate_other: { ta: '✏️ வேற ரேட்', en: '✏️ Other rate', te: '✏️ వేరే రేటు' },
  amt_change: { ta: '✏️ இல்ல, மாத்தறேன்', en: '✏️ No, change it', te: '✏️ కాదు, మారుస్తా' },
  driver_me: { ta: '🙋 நானே ஓட்டறேன்', en: "🙋 I'm driving", te: '🙋 నేనే నడుపుతా' },
  driver_other: { ta: '👤 வேற டிரைவர்', en: '👤 Another driver', te: '👤 వేరే డ్రైవర్' },
  time_6: { ta: '🌅 காலை 6 மணி', en: '🌅 6 AM', te: '🌅 ఉదయం 6' },
  time_9: { ta: '☀️ காலை 9 மணி', en: '☀️ 9 AM', te: '☀️ ఉదయం 9' },
  time_other: { ta: '🕑 வேற டைம்', en: '🕑 Other time', te: '🕑 వేరే టైమ్' },
  confirm_ok: { ta: '✅ சரி', en: '✅ Correct', te: '✅ సరైనది' },
  confirm_change: { ta: '✏️ மாத்தணும்', en: '✏️ Change', te: '✏️ మార్చాలి' },
  pod_now: { ta: '📸 இப்போ அனுப்பறேன்', en: '📸 Sending now', te: '📸 ఇప్పుడు పంపుతా' },
  pod_tomorrow: { ta: '🕘 நாளைக்கு தரேன்', en: '🕘 Tomorrow', te: '🕘 రేపు ఇస్తా' },
  pod_again: { ta: '📸 மறுபடி அனுப்பறேன்', en: '📸 Send again', te: '📸 మళ్లీ పంపుతా' },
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

/** One line per detail we need from the transporter, in the order we ask. */
const DETAIL_LINES = {
  rate: { ta: '💰 ஒரு டன்னுக்கு உங்க ரேட்', en: '💰 Your rate per ton', te: '💰 ఒక టన్నుకు మీ రేటు' },
  driver_mobile: { ta: '📞 டிரைவர் மொபைல் நம்பர்', en: '📞 Driver mobile number', te: '📞 డ్రైవర్ మొబైల్ నంబర్' },
  vehicle_no: { ta: '🔢 வண்டி நம்பர்', en: '🔢 Truck number', te: '🔢 వాహనం నంబర్' },
  vehicle_type: { ta: '🚚 வண்டி டைப் (10 wheel / 12 wheel)', en: '🚚 Truck type (10 wheel / 12 wheel)', te: '🚚 వాహనం టైప్ (10 wheel / 12 wheel)' },
};
export const DETAILS = Object.freeze(Object.keys(DETAIL_LINES));
const detailLines = (lang, items) => items.map((k) => pick(lang, DETAIL_LINES[k])).join('\n');

const M = {
  /** First message to a transporter we haven't asked yet. In all three languages on purpose. Template (no variables). */
  language: {
    template: true,
    body: () =>
      'வணக்கம் 🙏 Claritas Recyclers-ல இருந்து பேசறோம்.\nஎந்த மொழியில பேசலாம்?\n\nనమస్కారం 🙏 Claritas Recyclers నుండి మాట్లాడుతున్నాం.\nఏ భాషలో మాట్లాడాలి?\n\nHello 🙏 This is Claritas Recyclers.\nWhich language do you prefer?',
    params: () => [],
    interactive: () => ({ buttons: [btn('lang_ta', 'ta'), btn('lang_te', 'te'), btn('lang_en', 'en')] }),
  },

  enquiry: {
    template: true,
    body: (lang, r, name) =>
      pick(lang, {
        ta: `வணக்கம் ${name} 🙏\nபுது லோடு இருக்கு 🚛\n\n📍 ${route(r, 'ta')} (${km(r, 'ta')})\n📦 ${r.material} · ${qty(r, 'ta')}\n🚚 ${r.vehicleName}\n📅 ${day(r.loading_date, 'ta')}\n🔖 ${r.requirement_no}\n\nவண்டி கிடைக்குமா?`,
        en: `Hello ${name} 🙏\nNew load ready 🚛\n\n📍 ${route(r, 'en')} (${km(r, 'en')})\n📦 ${r.material} · ${qty(r, 'en')}\n🚚 ${r.vehicleName}\n📅 ${day(r.loading_date, 'en')}\n🔖 ${r.requirement_no}\n\nIs a truck available?`,
        te: `నమస్కారం ${name} 🙏\nకొత్త లోడ్ ఉంది 🚛\n\n📍 ${route(r, 'te')} (${km(r, 'te')})\n📦 ${r.material} · ${qty(r, 'te')}\n🚚 ${r.vehicleName}\n📅 ${day(r.loading_date, 'te')}\n🔖 ${r.requirement_no}\n\nవాహనం దొరుకుతుందా?`,
      }),
    params: (lang, r) => [r.requirement_no, route(r, lang), km(r, lang), r.material, qty(r, lang), r.vehicleName, day(r.loading_date, lang)],
    interactive: (lang) => buttons(lang, 'avail_yes', 'avail_no'),
  },

  /** No answer yet. A chat message: outside the 24-hour window the approved enquiry template goes again instead. */
  reminder: {
    body: (lang, r) =>
      pick(lang, {
        ta: `${route(r, 'ta')} லோடுக்கு (${day(r.loading_date, 'ta')}) இன்னும் உங்க பதில் வரல 🙂\nவண்டி இருக்கா?\n🔖 ${r.requirement_no}`,
        en: `We're still waiting for your answer for ${route(r, 'en')} (${day(r.loading_date, 'en')}) 🙂\nDo you have a truck?\n🔖 ${r.requirement_no}`,
        te: `${route(r, 'te')} లోడ్ (${day(r.loading_date, 'te')}) కోసం మీ సమాధానం ఇంకా రాలేదు 🙂\nవాహనం ఉందా?\n🔖 ${r.requirement_no}`,
      }),
    interactive: (lang) => buttons(lang, 'avail_yes', 'skip_load'),
  },

  /**
   * "Truck available": everything in one message, from every transporter, before any rate is approved. Afterwards
   * the same message lists only what is still missing. Past rates on the route are never shown: they are other
   * transporters' agreed rates.
   */
  askDetails: {
    body: (lang, r, items = DETAILS, again = false) => {
      const lines = detailLines(lang, items);
      if (again) {
        return pick(lang, {
          ta: `${route(r, 'ta')} (${day(r.loading_date, 'ta')}) லோடுக்கு உங்க விவரத்துக்கு காத்திருக்கோம் 🙂\n\n${lines}\n\nநன்றி 🙏`,
          en: `We're waiting for your details for\n${route(r, 'en')} (${day(r.loading_date, 'en')}) 🙂\n\n${lines}\n\nThank you 🙏`,
          te: `${route(r, 'te')} (${day(r.loading_date, 'te')}) లోడ్ కోసం మీ వివరాల కోసం ఎదురుచూస్తున్నాం 🙂\n\n${lines}\n\nధన్యవాదాలు 🙏`,
        });
      }
      if (items.length === DETAILS.length) {
        return pick(lang, {
          ta: `சூப்பர் 👍\nஇந்த 4 விவரமும் ஒரே மெசேஜ்ல அனுப்புங்க 👇\n\n${lines}\n\nநன்றி 🙏`,
          en: `Great 👍\nPlease send these 4 details in one message 👇\n\n${lines}\n\nThank you 🙏`,
          te: `సూపర్ 👍\nఈ 4 వివరాలు ఒకే మెసేజ్‌లో పంపండి 👇\n\n${lines}\n\nధన్యవాదాలు 🙏`,
        });
      }
      return pick(lang, {
        ta: `இதையும் அனுப்புங்க 🙏\n\n${lines}`,
        en: `Please send this too 🙏\n\n${lines}`,
        te: `ఇది కూడా పంపండి 🙏\n\n${lines}`,
      });
    },
  },

  rateType: {
    body: (lang) =>
      pick(lang, {
        ta: 'சரி, ஒரு டன்னுக்கு உங்க ரேட்டை டைப் பண்ணுங்க ✍️',
        en: 'OK, please type your rate per ton ✍️',
        te: 'సరే, ఒక టన్నుకు మీ రేటును టైప్ చేయండి ✍️',
      }),
  },

  /** A plain number that is too big (or too short) to be sure of: per ton, or for the whole load? */
  confirmUnit: {
    body: (lang, r, figure) =>
      pick(lang, {
        ta: `${money(figure)} ஒரு டன்னுக்கா, மொத்த லோடுக்கா?`,
        en: `Is ${money(figure)} per ton, or for the full load?`,
        te: `${money(figure)} ఒక టన్నుకా, మొత్తం లోడ్‌కా?`,
      }),
    interactive: (lang, r, figure) => ({
      buttons: [
        { id: `ton_${figure}`, title: pick(lang, { ta: 'ஒரு டன்னுக்கு', en: 'Per ton', te: 'ఒక టన్నుకు' }) },
        { id: `rate_${figure}`, title: pick(lang, { ta: 'மொத்த லோடுக்கு', en: 'Full load', te: 'మొత్తం లోడ్‌కు' }) },
        btn('amt_change', lang),
      ],
    }),
  },

  quoteReceived: {
    body: (lang, r, amount) =>
      pick(lang, {
        ta: `நன்றி 🙏 ${money(amount)} குறிச்சுக்கிட்டோம்.\nஓகே ஆனதும் உடனே சொல்றோம்.`,
        en: `Thank you 🙏 Noted ${money(amount)}.\nWe'll tell you as soon as it's confirmed.`,
        te: `ధన్యవాదాలు 🙏 ${money(amount)} నోట్ చేసుకున్నాం.\nకన్ఫర్మ్ అయిన వెంటనే చెబుతాం.`,
      }),
  },

  /** An amount far above the usual rate for this route: ask before saving it. */
  confirmHigh: {
    body: (lang, r, amount) =>
      pick(lang, {
        ta: `${money(amount)} இந்த லோடுக்கு ரொம்ப அதிகமா இருக்கு 🤔\nசரியான ரேட் தானா?`,
        en: `${money(amount)} looks very high for this load 🤔\nIs that the right rate?`,
        te: `${money(amount)} ఈ లోడ్‌కు చాలా ఎక్కువగా ఉంది 🤔\nఇది సరైన రేటేనా?`,
      }),
    interactive: (lang, r, amount) => ({
      buttons: [{ id: `amt_yes_${amount}`, title: pick(lang, { ta: '👍 ஆமா, சரி', en: '👍 Yes, correct', te: '👍 అవును, సరైనదే' }) }, btn('amt_change', lang)],
    }),
  },

  declined: {
    body: (lang) =>
      pick(lang, {
        ta: 'சரி, பரவாயில்ல 🙏\nஅடுத்த லோடுக்கு கூப்பிடறோம்.',
        en: 'OK, no problem 🙏\nWe will ask you for the next load.',
        te: 'సరే, పర్వాలేదు 🙏\nతదుపరి లోడ్‌కు మిమ్మల్ని అడుగుతాం.',
      }),
  },

  notPicked: {
    body: (lang, r) =>
      pick(lang, {
        ta: `${route(r, 'ta')} (${day(r.loading_date, 'ta')}) லோடுக்கு இந்த தடவை வேற வண்டி எடுத்துட்டோம்.\nஉங்க ரேட்டுக்கு நன்றி, அடுத்த லோடுக்கு கூப்பிடறோம் 🙏`,
        en: `For ${route(r, 'en')} (${day(r.loading_date, 'en')}) we went with another truck this time.\nThanks for your rate, we'll ask you for the next load 🙏`,
        te: `${route(r, 'te')} (${day(r.loading_date, 'te')}) లోడ్‌కు ఈసారి వేరే వాహనం తీసుకున్నాం.\nమీ రేటుకు ధన్యవాదాలు, తదుపరి లోడ్‌కు అడుగుతాం 🙏`,
      }),
  },

  /**
   * Rate approved: the confirmation, with the truck and driver they already sent (`c`, agent_contacts).
   * Asks only for what is still missing. A chat message.
   */
  trip_request: {
    body: (lang, r, rate, c = {}, missing = [], again = false) => {
      const have = [
        [c.vehicle_no, c.vehicle_type].filter(Boolean).length ? `🚚 ${[c.vehicle_no, c.vehicle_type].filter(Boolean).join(' · ')}` : '',
        c.driver_mobile ? `📞 ${pick(lang, { ta: 'டிரைவர்', en: 'Driver', te: 'డ్రైవర్' })}: ${c.driver_mobile.slice(0, 5)} ${c.driver_mobile.slice(5)}` : '',
      ].filter(Boolean);
      const head = pick(lang, {
        ta: `${again ? 'ஞாபகப்படுத்தல் 🙂\n' : 'நல்ல செய்தி 🎉 '}உங்க ${money(rate)} ஓகே ஆயிடுச்சு!`,
        en: `${again ? 'Reminder 🙂\n' : 'Good news 🎉 '}Your rate of ${money(rate)} is confirmed!`,
        te: `${again ? 'గుర్తుచేస్తున్నాం 🙂\n' : 'శుభవార్త 🎉 '}మీ ${money(rate)} రేటు ఓకే అయింది!`,
      });
      const end = missing.length
        ? `${pick(lang, { ta: 'இதை அனுப்புங்க 👇', en: 'Please send 👇', te: 'ఇవి పంపండి 👇' })}\n${detailLines(lang, missing)}`
        : pick(lang, { ta: 'நல்லபடியா போயிட்டு வாங்க 🙏', en: 'Have a safe trip 🙏', te: 'జాగ్రత్తగా వెళ్లి రండి 🙏' });
      return [`${head}\n${route(r, lang)}, ${day(r.loading_date, lang)}\n🔖 ${r.requirement_no}`, have.join('\n'), end].filter(Boolean).join('\n\n');
    },
  },

  /** The transporter has no truck after the rate was approved: a thank-you, and the conversation ends. */
  thanks: {
    body: (lang) =>
      pick(lang, {
        ta: 'சரி, மிக்க நன்றி 🙏',
        en: 'OK, thank you 🙏',
        te: 'సరే, ధన్యవాదాలు 🙏',
      }),
  },

  askVehicle: {
    body: (lang) =>
      pick(lang, {
        ta: 'வண்டி நம்பர் அனுப்புங்க 🚚\n(உதா: TN 70 AB 4521)',
        en: 'Please send the truck number 🚚\n(e.g. TN 70 AB 4521)',
        te: 'వాహనం నంబర్ పంపండి 🚚\n(ఉదా: TN 70 AB 4521)',
      }),
  },
  /** Only the number is needed (a name they add is kept). */
  askDriverPhone: {
    body: (lang, r, name) =>
      pick(lang, {
        ta: `${name ? `${name} ` : 'டிரைவர் '}போன் நம்பர் அனுப்புங்க 📞\n(10 இலக்க மொபைல் நம்பர், உதா: 98765 43210)`,
        en: `Please send ${name ? `${name}'s` : "the driver's"} phone number 📞\n(10-digit mobile number, e.g. 98765 43210)`,
        te: `${name ? `${name} ` : 'డ్రైవర్ '}ఫోన్ నంబర్ పంపండి 📞\n(10 అంకెల మొబైల్ నంబర్, ఉదా: 98765 43210)`,
      }),
  },
  /** The number step got something that isn't a valid 10-digit mobile number. */
  askDriverPhoneAgain: {
    body: (lang) =>
      pick(lang, {
        ta: 'அந்த நம்பர் சரியா இல்ல 🙏 10 இலக்க மொபைல் நம்பர் அனுப்புங்க\n(உதா: 98765 43210)',
        en: "That doesn't look like a mobile number 🙏 Please send the 10-digit number\n(e.g. 98765 43210)",
        te: 'ఆ నంబర్ సరిగా లేదు 🙏 10 అంకెల మొబైల్ నంబర్ పంపండి\n(ఉదా: 98765 43210)',
      }),
  },
  /** "I'm driving" but we have no valid mobile number for them. */
  askDriverMobile: {
    body: (lang) =>
      pick(lang, {
        ta: 'சரி 👍 உங்க மொபைல் நம்பர் அனுப்புங்க\n(உதா: 98765 43210)',
        en: 'OK 👍 Please send your mobile number\n(e.g. 98765 43210)',
        te: 'సరే 👍 మీ మొబైల్ నంబర్ పంపండి\n(ఉదా: 98765 43210)',
      }),
  },
  confirmTrip: {
    body: (lang, r, c) =>
      pick(lang, {
        ta: `சரியா பாருங்க 👇\n\n🚚 ${c.vehicle_no}\n📞 ${[c.driver_name, c.driver_mobile].filter(Boolean).join(' · ')}\n📅 ${day(r.loading_date, 'ta')}${c.reporting_at ? `, ${clock(c.reporting_at, 'ta')}` : ''}\n📍 ${route(r, 'ta')}`,
        en: `Please check 👇\n\n🚚 ${c.vehicle_no}\n📞 ${[c.driver_name, c.driver_mobile].filter(Boolean).join(' · ')}\n📅 ${day(r.loading_date, 'en')}${c.reporting_at ? `, ${clock(c.reporting_at, 'en')}` : ''}\n📍 ${route(r, 'en')}`,
        te: `సరిచూడండి 👇\n\n🚚 ${c.vehicle_no}\n📞 ${[c.driver_name, c.driver_mobile].filter(Boolean).join(' · ')}\n📅 ${day(r.loading_date, 'te')}${c.reporting_at ? `, ${clock(c.reporting_at, 'te')}` : ''}\n📍 ${route(r, 'te')}`,
      }),
    interactive: (lang) => buttons(lang, 'confirm_ok', 'confirm_change'),
  },
  changeTrip: {
    body: (lang) =>
      pick(lang, {
        ta: 'சரி, மறுபடி சொல்லுங்க 🙂\nவண்டி நம்பர் என்ன?',
        en: "OK, let's do it again 🙂\nWhat is the truck number?",
        te: 'సరే, మళ్లీ చెప్పండి 🙂\nవాహనం నంబర్ ఏమిటి?',
      }),
  },
  bookingConfirmed: {
    body: (lang, r) =>
      pick(lang, {
        ta: `புக்கிங் கன்ஃபார்ம் ✅\n${route(r, 'ta')}, ${day(r.loading_date, 'ta')}\nநல்லபடியா போயிட்டு வாங்க 🙏`,
        en: `Booking confirmed ✅\n${route(r, 'en')}, ${day(r.loading_date, 'en')}\nHave a safe trip 🙏`,
        te: `బుకింగ్ కన్ఫర్మ్ అయింది ✅\n${route(r, 'te')}, ${day(r.loading_date, 'te')}\nజాగ్రత్తగా వెళ్లి రండి 🙏`,
      }),
  },

  pod_request: {
    template: true,
    body: (lang, r, again = false) =>
      pick(lang, {
        ta: `${again ? 'ஞாபகப்படுத்தல் 🙂\n' : ''}டெலிவரி ஆயிடுச்சா? 📦\n${route(r, 'ta')} · ${r.requirement_no}\n\nகையெழுத்து, சீல் போட்ட ரிசீவ்டு காப்பியை போட்டோ எடுத்து இங்கயே அனுப்புங்க 📸`,
        en: `${again ? 'Reminder 🙂\n' : ''}Is the delivery done? 📦\n${route(r, 'en')} · ${r.requirement_no}\n\nPlease take a photo of the signed and stamped received copy and send it here 📸`,
        te: `${again ? 'గుర్తుచేస్తున్నాం 🙂\n' : ''}డెలివరీ అయిందా? 📦\n${route(r, 'te')} · ${r.requirement_no}\n\nసంతకం, స్టాంప్ వేసిన రిసీవ్డ్ కాపీ ఫోటో తీసి ఇక్కడే పంపండి 📸`,
      }),
    params: (lang, r) => [r.requirement_no, route(r, lang)],
    interactive: (lang) => buttons(lang, 'pod_now', 'pod_tomorrow'),
  },
  podSendHere: {
    body: (lang) =>
      pick(lang, { ta: 'சரி 👍 போட்டோ இங்கயே அனுப்புங்க 📸', en: 'OK 👍 Please send the photo here 📸', te: 'సరే 👍 ఫోటో ఇక్కడే పంపండి 📸' }),
  },
  podTomorrow: {
    body: (lang) => pick(lang, { ta: 'சரி, நாளைக்கு அனுப்புங்க 🙏', en: 'OK, please send it tomorrow 🙏', te: 'సరే, రేపు పంపండి 🙏' }),
  },
  podReceived: {
    body: (lang) =>
      pick(lang, {
        ta: 'போட்டோ வந்துடுச்சு 👍\nசெக் பண்ணிட்டு சொல்றோம்.',
        en: 'Got the photo 👍\nWe will check it and tell you.',
        te: 'ఫోటో వచ్చింది 👍\nచెక్ చేసి చెబుతాం.',
      }),
  },
  podRejected: {
    template: true, // own template, so the transporter is told the POD was rejected and why
    body: (lang, r, note) =>
      pick(lang, {
        ta: `உங்க POD நிராகரிக்கப்பட்டது ❌${note ? `\nகாரணம்: ${note}` : ''}\n${route(r, 'ta')} · ${r.requirement_no}\nசரியான POD-ஐ மறுபடி அனுப்புங்க (சீல், கையெழுத்து தெளிவா தெரியணும்) 📸`,
        en: `Your POD was rejected ❌${note ? `\nReason: ${note}` : ''}\n${route(r, 'en')} · ${r.requirement_no}\nPlease upload the correct POD again (stamp and signature clearly visible) 📸`,
        te: `మీ POD తిరస్కరించబడింది ❌${note ? `\nకారణం: ${note}` : ''}\n${route(r, 'te')} · ${r.requirement_no}\nసరైన POD మళ్లీ పంపండి (స్టాంప్, సంతకం స్పష్టంగా కనిపించాలి) 📸`,
      }),
    // Template variables can't be empty or contain line breaks.
    params: (lang, r, note) => [
      r.requirement_no,
      route(r, lang),
      String(note || '').replace(/\s+/g, ' ').trim().slice(0, 300) || pick(lang, { ta: 'தெளிவா தெரியல', en: 'it was not clear', te: 'స్పష్టంగా లేదు' }),
    ],
    interactive: (lang) => buttons(lang, 'pod_again'),
  },
  podVerified: {
    body: (lang) =>
      pick(lang, {
        ta: 'POD ஓகே ✅\nஃபைனல் அப்ரூவல் ஆனதும் பேமெண்ட் வரும் 🙏',
        en: 'POD approved ✅\nPayment follows after the final approval 🙏',
        te: 'POD ఓకే ✅\nఫైనల్ అప్రూవల్ అయిన తర్వాత పేమెంట్ వస్తుంది 🙏',
      }),
  },
  podWrongType: {
    body: (lang) =>
      pick(lang, { ta: 'போட்டோ (JPG/PNG) இல்லனா PDF-ஆ அனுப்புங்க 🙏', en: 'Please send a photo (JPG/PNG) or a PDF 🙏', te: 'ఫోటో (JPG/PNG) లేదా PDF పంపండి 🙏' }),
  },
  podTooLarge: {
    body: (lang) =>
      pick(lang, {
        ta: 'ஃபைல் 8 MB-க்கு மேல இருக்கு. சின்ன போட்டோ அனுப்புங்க 🙏',
        en: 'The file is bigger than 8 MB. Please send a smaller photo 🙏',
        te: 'ఫైల్ 8 MB కంటే పెద్దగా ఉంది. చిన్న ఫోటో పంపండి 🙏',
      }),
  },

  /** They asked (typed) for another language: confirm, then the last question is sent again in it. */
  langSwitched: {
    body: (lang) =>
      pick(lang, {
        ta: 'சரி 👍 இனிமே தமிழ்ல பேசறோம்.',
        en: "Sure 👍 I'll continue in English.",
        te: 'సరే 👍 ఇకపై తెలుగులో మాట్లాడతాం.',
      }),
  },

  /** A reply we couldn't understand: show the same buttons again (sent once per step). */
  nudge: {
    body: (lang) =>
      pick(lang, {
        ta: 'புரியல 🙏 கீழ ஒண்ணு தொடுங்க, இல்லனா டைப் பண்ணுங்க.',
        en: "Sorry, I didn't get that 🙏 Tap one below, or type it.",
        te: 'అర్థం కాలేదు 🙏 కింద ఒకటి నొక్కండి, లేదా టైప్ చేయండి.',
      }),
    interactive: (lang, ids) => (ids?.length ? buttons(lang, ...ids) : null),
  },

  /** A question the agent answered from the trip details. */
  answer: { body: (lang, text) => text },

  /** A question the agent can't answer, or "Call me": who to call (Settings > WhatsApp chat). */
  manager: {
    body: (lang, name, phone) =>
      phone
        ? pick(lang, {
            ta: `இதுக்கு நம்ம ${name} கிட்ட பேசுங்க 📞\n${phone}`,
            en: `Please talk to our ${name} for this 📞\n${phone}`,
            te: `దీని గురించి మా ${name} తో మాట్లాడండి 📞\n${phone}`,
          })
        : pick(lang, {
            ta: 'நம்ம ஆளு உங்களுக்கு சீக்கிரம் கால் பண்ணுவாங்க 📞',
            en: 'Our team will call you soon 📞',
            te: 'మా టీమ్ త్వరలో మీకు కాల్ చేస్తుంది 📞',
          }),
  },
};

/** Which template a message kind uses when the 24-hour chat window is closed (null = none). */
export const templateKindOf = (key) => (M[key]?.template ? M[key].templateKind || key : null);

/**
 * Builds one message: say('enquiry', 'ta', r, 'Murugan').
 * `lang` is 'ta', 'en' or 'te' ('language' lists all three and ignores it).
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
