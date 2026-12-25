/**
 * Everything a reminder call says, in Tamil (ta), Telugu (te) and English (en). The words are fixed: only the
 * places and the date of the saved requirement are filled in (FRD FR-TR-144 to 147). No rate, and no other
 * transporter, is ever mentioned.
 * DRAFT wording: a native Tamil and a native Telugu speaker must check it before real calls are made.
 */
import { day } from './agent.messages.js';

export const LANGUAGE_KEYS = Object.freeze({ 1: 'ta', 2: 'te', 3: 'en' });
export const KEY_REPEAT = '8';
export const KEY_STOP = '9';
const MAX_SPOKEN_LOADS = 3; // more than this is too long to listen to

/** Spoken names of the places in the locations list: [Tamil, Telugu]. Short codes such as "(MVM)" are not read out. */
const SPOKEN = {
  aswaraopet: ['அஸ்வாராவ்பேட்டை', 'అశ్వారావుపేట'],
  bangalore: ['பெங்களூரு', 'బెంగళూరు'],
  bengaluru: ['பெங்களூரு', 'బెంగళూరు'],
  chennai: ['சென்னை', 'చెన్నై'],
  coimbatore: ['கோயம்புத்தூர்', 'కోయంబత్తూరు'],
  'electronic city': ['எலக்ட்ரானிக் சிட்டி', 'ఎలక్ట్రానిక్ సిటీ'],
  hoskote: ['ஹோஸ்கோட்', 'హోస్కోటే'],
  hosur: ['ஓசூர்', 'హోసూర్'],
  hyderabad: ['ஹைதராபாத்', 'హైదరాబాద్'],
  'hyderabad / andhra / telangana': ['ஹைதராபாத், ஆந்திரா, தெலங்கானா', 'హైదరాబాద్, ఆంధ్ర, తెలంగాణ'],
  kerala: ['கேரளா', 'కేరళ'],
  kochi: ['கொச்சி', 'కొచ్చి'],
  kundrathur: ['குன்றத்தூர்', 'కుండ్రత్తూర్'],
  madathukulam: ['மடத்துக்குளம்', 'మడత్తుకుళం'],
  madhavaram: ['மாதவரம்', 'మాధవరం'],
  madurai: ['மதுரை', 'మదురై'],
  mettupalayam: ['மேட்டுப்பாளையம்', 'మెట్టుపాళయం'],
  mumbai: ['மும்பை', 'ముంబై'],
  nelamangala: ['நெலமங்களா', 'నెలమంగళ'],
  pochampalli: ['போச்சம்பள்ளி', 'పోచంపల్లి'],
  pondicherry: ['பாண்டிச்சேரி', 'పాండిచ్చేరి'],
  pune: ['புனே', 'పూణే'],
  salem: ['சேலம்', 'సేలం'],
  sathyamangalam: ['சத்தியமங்கலம்', 'సత్యమంగళం'],
  sivakasi: ['சிவகாசி', 'శివకాశి'],
  thanjavur: ['தஞ்சாவூர்', 'తంజావూరు'],
  tirunelveli: ['திருநெல்வேலி', 'తిరునెల్వేలి'],
  visakhapatnam: ['விசாகப்பட்டினம்', 'విశాఖపట్నం'],
};

const plainName = (name) =>
  String(name || '')
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** { text, missing }: the place as spoken in `lang`; missing = there is no spoken form yet, so the stored name is used. */
export function spokenPlace(name, lang) {
  const stored = plainName(name);
  if (lang === 'en') return { text: stored, missing: false };
  const known = SPOKEN[stored.toLowerCase()]?.[lang === 'ta' ? 0 : 1];
  return { text: known || stored, missing: !known };
}

const TEXT = {
  ta: {
    hello: 'வணக்கம், கிளாரிடாஸ் ரீசைக்ளர்ஸ்ல இருந்து பேசறோம்.',
    one: 'உங்களுக்கு ஒரு லோடு இருக்கு.',
    many: (n) => `உங்களுக்கு ${n} லோடு இருக்கு.`,
    nth: (i) => `லோடு ${i}.`,
    load: (f, t, d) => `லோடிங்: ${f}. டெலிவரி: ${t}. தேதி: ${d}.`,
    ask: 'வண்டி இருந்தா வாட்ஸ்அப்ல பதில் அனுப்புங்க. விவரத்தை மறுபடி அனுப்பறோம்.',
    keys: `மறுபடி கேக்க ${KEY_REPEAT} அழுத்துங்க. இந்த மாதிரி கால் வேண்டாம்னா ${KEY_STOP} அழுத்துங்க.`,
    stopped: 'சரி, இனிமே கால் பண்ண மாட்டோம். நன்றி.',
    choose: 'தமிழுக்கு ஒண்ணு அழுத்துங்க.',
  },
  te: {
    hello: 'నమస్కారం, క్లారిటాస్ రీసైక్లర్స్ నుండి మాట్లాడుతున్నాం.',
    one: 'మీ కోసం ఒక లోడ్ ఉంది.',
    many: (n) => `మీ కోసం ${n} లోడ్లు ఉన్నాయి.`,
    nth: (i) => `లోడ్ ${i}.`,
    load: (f, t, d) => `లోడింగ్: ${f}. డెలివరీ: ${t}. తేదీ: ${d}.`,
    ask: 'వాహనం ఉంటే వాట్సాప్‌లో రిప్లై ఇవ్వండి. వివరాలు మళ్లీ పంపుతున్నాం.',
    keys: `మళ్లీ వినడానికి ${KEY_REPEAT} నొక్కండి. ఇలాంటి కాల్స్ వద్దనుకుంటే ${KEY_STOP} నొక్కండి.`,
    stopped: 'సరే, ఇకపై కాల్ చేయం. ధన్యవాదాలు.',
    choose: 'తెలుగు కోసం రెండు నొక్కండి.',
  },
  en: {
    hello: 'Hello, this is Claritas Recyclers.',
    one: 'We have a load for you.',
    many: (n) => `We have ${n} loads for you.`,
    nth: (i) => `Load ${i}.`,
    load: (f, t, d) => `Loading: ${f}. Delivery: ${t}. Date: ${d}.`,
    ask: 'If you have a truck, please reply on WhatsApp. We are sending the details again.',
    keys: `To hear this again, press ${KEY_REPEAT}. To stop these calls, press ${KEY_STOP}.`,
    stopped: 'OK, we will not call you again. Thank you.',
    choose: 'For English, press three.',
  },
};

/** "Press 1 for Tamil, 2 for Telugu, 3 for English", each part in its own language. */
export const languageQuestion = () =>
  ['ta', 'te', 'en'].map((lang, i) => ({ lang, text: i ? TEXT[lang].choose : `${TEXT[lang].hello} ${TEXT[lang].choose}` }));

/** The load message. `loads` = [{ from, to, date: 'YYYY-MM-DD' }]. Returns { text, missing: [place names with no spoken form] }. */
export function loadMessage(loads, lang) {
  const t = TEXT[lang];
  const missing = new Set();
  const spoken = (name) => {
    const p = spokenPlace(name, lang);
    if (p.missing) missing.add(plainName(name));
    return p.text;
  };
  const lines = loads
    .slice(0, MAX_SPOKEN_LOADS)
    .map((l, i) => `${loads.length > 1 ? `${t.nth(i + 1)} ` : ''}${t.load(spoken(l.from), spoken(l.to), day(l.date, lang))}`);
  return { text: [t.hello, loads.length > 1 ? t.many(loads.length) : t.one, ...lines, t.ask, t.keys].join(' '), missing: [...missing] };
}

export const stoppedMessage = (lang) => TEXT[lang].stopped;
