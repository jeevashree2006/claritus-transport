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

  reminder: {
    template: true,
    body: (lang, r) =>
      pick(lang, {
        ta: `${route(r, 'ta')} லோடுக்கு (${day(r.loading_date, 'ta')}) இன்னும் உங்க பதில் வரல 🙂\nவண்டி இருக்கா?`,
        en: `We're still waiting for your answer for ${route(r, 'en')} (${day(r.loading_date, 'en')}) 🙂\nDo you have a truck?`,
        te: `${route(r, 'te')} లోడ్ (${day(r.loading_date, 'te')}) కోసం మీ సమాధానం ఇంకా రాలేదు 🙂\nవాహనం ఉందా?`,
      }),
    params: (lang, r) => [r.requirement_no, route(r, lang), day(r.loading_date, lang)],
    interactive: (lang) => buttons(lang, 'avail_yes', 'skip_load'),
  },

  /**
   * Rate question. Past rates on the route are never shown or suggested: they are other
   * transporters' agreed rates and would anchor bids. (Route history is only used inside the
   * agent, to ask before saving a very high rate.) Taps on old rate lists still work.
   */
  rateAsk: {
    body: (lang) =>
      pick(lang, {
        ta: 'சூப்பர் 👍 உங்க மொத்த ரேட் என்ன?\nடைப் பண்ணுங்க (உதா: 45000)',
        en: "Great 👍 What's your total rate?\nPlease type it (e.g. 45000)",
        te: 'సూపర్ 👍 మీ మొత్తం రేటు ఎంత?\nటైప్ చేయండి (ఉదా: 45000)',
      }),
    interactive: () => null,
  },

  rateType: {
    body: (lang) =>
      pick(lang, {
        ta: 'சரி, உங்க மொத்த ரேட்டை டைப் பண்ணுங்க ✍️\n(உதா: 45000)',
        en: 'OK, please type your total rate ✍️\n(e.g. 45000)',
        te: 'సరే, మీ మొత్తం రేటును టైప్ చేయండి ✍️\n(ఉదా: 45000)',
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

  /** "56" for a full trip is almost certainly ₹56,000: ask instead of guessing. */
  confirmAmount: {
    body: (lang, r, amount) =>
      pick(lang, {
        ta: `${amount}-னா ${money(amount * 1000)} தானே?`,
        en: `${amount} means ${money(amount * 1000)}, right?`,
        te: `${amount} అంటే ${money(amount * 1000)} కదా?`,
      }),
    interactive: (lang, r, amount) => ({
      buttons: [
        { id: `amt_yes_${amount * 1000}`, title: `👍 ${pick(lang, { ta: 'ஆமா', en: 'Yes', te: 'అవును' })}, ${money(amount * 1000)}` },
        btn('amt_change', lang),
      ],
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

  /** They quoted per tonne (or a figure that looks like it): show the working and ask if the total is final. */
  confirmPerTon: {
    body: (lang, r, total, rate, tonnes) => {
      const sum = `${tonnes} × ${money(rate)} = ${money(total)}`;
      return pick(lang, {
        ta: `ஒரு டன் ${money(rate)}-னு எடுத்துக்கிட்டோம்.\n${sum} (${tonnes} டன் லோடு)\n\nஇந்த மொத்த தொகை final தானா?`,
        en: `We read ${money(rate)} as the rate per tonne.\n${sum} (${tonnes} tonne load)\n\nIs this total final?`,
        te: `ఒక టన్నుకు ${money(rate)} అని తీసుకున్నాం.\n${sum} (${tonnes} టన్నుల లోడ్)\n\nఈ మొత్తం ఫైనలేనా?`,
      });
    },
    interactive: (lang, r, total, rate, tonnes, guessed) => ({
      buttons: [
        { id: `amt_yes_${total}`, title: `👍 ${pick(lang, { ta: 'ஆமா', en: 'Yes', te: 'అవును' })}, ${money(total)}` },
        btn('amt_change', lang),
        // Only when they never said "per tonne": the figure may be the whole-trip rate after all.
        ...(guessed ? [{ id: `rate_${rate}`, title: `${pick(lang, { ta: 'மொத்தமே', en: 'Total is', te: 'మొత్తమే' })} ${money(rate)}` }] : []),
      ],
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

  /** Rate approved: the first question of the truck details. Template. */
  trip_request: {
    template: true,
    body: (lang, r, rate, again = false) =>
      pick(lang, {
        ta: `${again ? 'ஞாபகப்படுத்தல் 🙂\n' : 'நல்ல செய்தி 🎉 '}உங்க ${money(rate)} ஓகே ஆயிடுச்சு!\n${route(r, 'ta')}, ${day(r.loading_date, 'ta')}\n🔖 ${r.requirement_no}\n\nவண்டி நம்பர் அனுப்புங்க\n(உதா: TN 70 AB 4521)`,
        en: `${again ? 'Reminder 🙂\n' : 'Good news 🎉 '}Your rate of ${money(rate)} is confirmed!\n${route(r, 'en')}, ${day(r.loading_date, 'en')}\n🔖 ${r.requirement_no}\n\nPlease send the truck number\n(e.g. TN 70 AB 4521)`,
        te: `${again ? 'గుర్తుచేస్తున్నాం 🙂\n' : 'శుభవార్త 🎉 '}మీ ${money(rate)} రేటు ఓకే అయింది!\n${route(r, 'te')}, ${day(r.loading_date, 'te')}\n🔖 ${r.requirement_no}\n\nవాహనం నంబర్ పంపండి\n(ఉదా: TN 70 AB 4521)`,
      }),
    params: (lang, r, rate) => [r.requirement_no, route(r, lang), money(rate), day(r.loading_date, lang)],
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
  askDriver: {
    body: (lang) => pick(lang, { ta: 'டிரைவர் யாரு?', en: 'Who is driving?', te: 'డ్రైవర్ ఎవరు?' }),
    interactive: (lang) => buttons(lang, 'driver_me', 'driver_other'),
  },
  askDriverDetails: {
    body: (lang) =>
      pick(lang, {
        ta: 'டிரைவர் பேரும் போன் நம்பரும் அனுப்புங்க\n(உதா: ரவி 98765 43210)',
        en: "Please send the driver's name and phone number\n(e.g. Ravi 98765 43210)",
        te: 'డ్రైవర్ పేరు, ఫోన్ నంబర్ పంపండి\n(ఉదా: రవి 98765 43210)',
      }),
  },
  /** "Another driver": the name first, then the number (one question at a time). */
  askDriverName: {
    body: (lang) =>
      pick(lang, {
        ta: 'டிரைவர் பேர் என்ன? 👤\n(உதா: ரவி)',
        en: "What is the driver's name? 👤\n(e.g. Ravi)",
        te: 'డ్రైవర్ పేరు ఏమిటి? 👤\n(ఉదా: రవి)',
      }),
  },
  askDriverPhone: {
    body: (lang, r, name) =>
      pick(lang, {
        ta: `${name ? `${name} ` : 'டிரைவர் '}போன் நம்பர் அனுப்புங்க 📞\n(10 இலக்க மொபைல் நம்பர், உதா: 98765 43210)`,
        en: `Please send ${name ? `${name}'s` : "the driver's"} phone number 📞\n(10-digit mobile number, e.g. 98765 43210)`,
        te: `${name ? `${name} ` : 'డ్రైవర్ '}ఫోన్ నంబర్ పంపండి 📞\n(10 అంకెల మొబైల్ నంబర్, ఉదా: 98765 43210)`,
      }),
  },
  /** The name step got something that isn't a name. */
  askDriverNameAgain: {
    body: (lang) =>
      pick(lang, {
        ta: 'டிரைவர் பேர் மட்டும் அனுப்புங்க 🙏\n(உதா: ரவி)',
        en: "Please send only the driver's name 🙏\n(e.g. Ravi)",
        te: 'డ్రైవర్ పేరు మాత్రమే పంపండి 🙏\n(ఉదా: రవి)',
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
  askTime: {
    body: (lang, r) =>
      pick(lang, {
        ta: `லோடிங்குக்கு (${day(r.loading_date, 'ta')}) எத்தனை மணிக்கு வருவீங்க?`,
        en: `What time will you reach for loading (${day(r.loading_date, 'en')})?`,
        te: `లోడింగ్‌కు (${day(r.loading_date, 'te')}) ఎన్ని గంటలకు వస్తారు?`,
      }),
    interactive: (lang) => buttons(lang, 'time_6', 'time_9', 'time_other'),
  },
  askTimeType: {
    body: (lang) =>
      pick(lang, {
        ta: 'எத்தனை மணிக்குனு டைப் பண்ணுங்க\n(உதா: காலை 7.30)',
        en: 'Please type the time\n(e.g. 7:30 am)',
        te: 'ఎన్ని గంటలకో టైప్ చేయండి\n(ఉదా: ఉదయం 7.30)',
      }),
  },
  confirmTrip: {
    body: (lang, r, c) =>
      pick(lang, {
        ta: `சரியா பாருங்க 👇\n\n🚚 ${c.vehicle_no}\n👤 ${c.driver_name} · ${c.driver_mobile}\n⏰ ${day(r.loading_date, 'ta')}, ${clock(c.reporting_at, 'ta')}\n📍 ${route(r, 'ta')}`,
        en: `Please check 👇\n\n🚚 ${c.vehicle_no}\n👤 ${c.driver_name} · ${c.driver_mobile}\n⏰ ${day(r.loading_date, 'en')}, ${clock(c.reporting_at, 'en')}\n📍 ${route(r, 'en')}`,
        te: `సరిచూడండి 👇\n\n🚚 ${c.vehicle_no}\n👤 ${c.driver_name} · ${c.driver_mobile}\n⏰ ${day(r.loading_date, 'te')}, ${clock(c.reporting_at, 'te')}\n📍 ${route(r, 'te')}`,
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
