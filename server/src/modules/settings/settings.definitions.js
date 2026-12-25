/**
 * Every admin-editable setting, in one place ("Configure, do not hardcode").
 * The API, the validation and the Settings page are all driven by this file.
 *
 * Only settings that some part of the application actually reads are listed here.
 * Add a setting at the same time as the code that uses it - never ahead of it.
 *
 * Setting fields
 *   key         unique id, '<section>.<name>'. Never rename a key once saved values exist.
 *   section     tab it belongs to (see SECTIONS)
 *   label/help  text shown on the page (sentence case)
 *   frd         FRD / BRD reference shown as a pill
 *   tbc         true = "TBC with client" pill (rule not yet confirmed)
 *   usedBy      short note naming the screen or code that reads the setting
 *   type        number | boolean | select | multi | list | text | checklist | fields | groups
 *   default     value in force when no admin has changed it
 *
 * Type-specific fields
 *   number      min, max, unit, integer (default true), step
 *   select      options [{ value, label }]
 *   multi       options [{ value, label }], minItems        value: array of option values
 *   list        maxItems, maxLength                         value: array of lines (one per line)
 *   text        maxLength, allowEmpty                       value: string
 *   checklist   groups [{ label, items: [{ value, label }] }]  value: array of ticked item values
 *   fields      fields [{ key, label, type: number|boolean, summary, ... }]  value: { [key]: v }
 *   groups      groups [{ key, label, fields: [...] }]      value: { [groupKey]: { [key]: v } }
 */

export const SECTIONS = Object.freeze([
  {
    key: 'appearance',
    title: 'Theme',
    description: 'The colours of the app for everyone: top bar, menu, buttons and highlights.',
  },
  {
    key: 'trips',
    title: 'Trips & Follow-up',
    description: 'When a vehicle counts as reported late.',
  },
  {
    key: 'payments',
    title: 'Payments & deductions',
    description: 'What is taken off a trip before the advance and the final payment: tarpaulin, loading charge and the balance held until delivery.',
  },
  {
    key: 'reports',
    title: 'Reports',
    description: 'The period reports open with and when the financial year starts.',
  },
  {
    key: 'general',
    title: 'General',
    description: 'The time zone used to work out where a month, quarter or year starts.',
  },
  {
    key: 'vetting',
    title: 'Transporter check',
    description: 'When the transporter check on the quotations flags something. It only shows facts; it never rejects a transporter.',
  },
  {
    key: 'whatsapp',
    title: 'WhatsApp chat',
    description: 'Who transporters are told to call when the AI agent can’t answer their question on WhatsApp.',
  },
  {
    key: 'calls',
    title: 'Reminder calls',
    description: 'Phones a transporter who has not answered a load enquiry on WhatsApp, and sends the enquiry again after the call. Only transporters marked as agreed on their page are called.',
  },
  {
    key: 'dailyReport',
    title: 'Daily report',
    description: 'A PDF of the requirements created that day and the stage each one is at, sent to the MD on WhatsApp every day.',
  },
]);

/** Every half hour from 6:00 am to 11:00 pm, as { value: '19:00', label: '7:00 pm' }. */
const HALF_HOURS = Array.from({ length: 35 }, (_, i) => {
  const hour = 6 + Math.floor(i / 2);
  const minutes = i % 2 ? '30' : '00';
  return {
    value: `${String(hour).padStart(2, '0')}:${minutes}`,
    label: `${hour % 12 || 12}:${minutes} ${hour < 12 ? 'am' : 'pm'}`,
  };
});

export const SETTINGS = Object.freeze([
  // ---- Theme --------------------------------------------------------------
  {
    key: 'appearance.theme',
    section: 'appearance',
    label: 'Colour theme',
    help: 'Applies to every user. Status colours (green, amber, red) stay the same in every theme.',
    frd: 'UI',
    usedBy: 'Whole app: top bar, menu, buttons and highlights',
    type: 'select',
    display: 'theme', // the Settings page shows colour swatches instead of a dropdown
    // Keep in step with client/src/theme/themes.js.
    options: [
      { value: 'charcoal', label: 'Charcoal + Orange' },
      { value: 'blue', label: 'Blue' },
      { value: 'teal', label: 'Deep Teal' },
      { value: 'forest', label: 'Forest Green' },
      { value: 'purple', label: 'Royal Purple' },
      { value: 'wine', label: 'Wine' },
      { value: 'slate', label: 'Slate + Orange' },
      { value: 'navyorange', label: 'Navy + Orange' },
      { value: 'black', label: 'Black + Orange' },
    ],
    default: 'blue',
  },

  // ---- Trips & Follow-up --------------------------------------------------
  {
    key: 'trips.delayThresholdMinutes',
    section: 'trips',
    label: 'Count a vehicle as late when it is loaded more than',
    help: 'Compared with the expected reporting time entered at booking. Shown in the "Reported late" column of the Success rate page.',
    frd: 'FR-TR-078',
    usedBy: 'Success rate page: "Reported late" column',
    type: 'number',
    unit: 'minutes',
    min: 0,
    max: 1440,
    default: 30,
  },

  // ---- Payments & deductions ----------------------------------------------
  {
    key: 'payments.tarpaulinTonnes',
    section: 'payments',
    label: 'Tarpaulin weight taken off the loaded tonnes',
    help: 'Only the remaining tonnes are paid. 8 t loaded and 0.2 here means payment for 7.8 t.',
    frd: 'Payments',
    usedBy: 'Trip follow-up: advance and deductions box, and the final payment',
    type: 'number',
    unit: 'tonnes',
    min: 0,
    max: 5,
    integer: false,
    step: 0.1,
    default: 0.2,
  },
  {
    key: 'payments.loadingChargeUpTo12',
    section: 'payments',
    label: 'Loading charge: 12 wheel and smaller',
    help: 'Taken off the payable for 8, 10 and 12 wheel vehicles.',
    frd: 'Payments',
    usedBy: 'Trip follow-up: advance and deductions box, and the final payment',
    type: 'number',
    unit: 'rupees',
    min: 0,
    max: 100000,
    default: 500,
  },
  {
    key: 'payments.loadingChargeAbove12',
    section: 'payments',
    label: 'Loading charge: above 12 wheel',
    help: 'Taken off the payable for 14 and 18 wheel vehicles.',
    frd: 'Payments',
    usedBy: 'Trip follow-up: advance and deductions box, and the final payment',
    type: 'number',
    unit: 'rupees',
    min: 0,
    max: 100000,
    default: 1300,
  },
  {
    key: 'payments.heldBalanceBelow12',
    section: 'payments',
    label: 'Held balance: below 12 wheel',
    help: 'Kept back from the advance and paid with the final payment (8 and 10 wheel).',
    frd: 'Payments',
    usedBy: 'Trip follow-up: advance and deductions box, and the final payment',
    type: 'number',
    unit: 'rupees',
    min: 0,
    max: 1000000,
    default: 3000,
  },
  {
    key: 'payments.heldBalanceFrom12',
    section: 'payments',
    label: 'Held balance: 12 wheel and above',
    help: 'Kept back from the advance and paid with the final payment (12, 14 and 18 wheel).',
    frd: 'Payments',
    usedBy: 'Trip follow-up: advance and deductions box, and the final payment',
    type: 'number',
    unit: 'rupees',
    min: 0,
    max: 1000000,
    default: 5000,
  },

  {
    key: 'payments.sameAdminApprovesBank',
    section: 'payments',
    label: 'Let the same admin approve bank details they entered',
    help: 'Off: a second person has to approve a transporter\'s bank details (safer, the default). On: the admin who entered them can approve them too. Every approval is recorded in the Audit logs.',
    frd: 'FR-CM-005',
    usedBy: 'Transporters page: Approve and Reject on bank details',
    type: 'boolean',
    default: false,
  },

  // ---- Reports ------------------------------------------------------------
  {
    key: 'reports.defaultPeriod',
    section: 'reports',
    label: 'Default date filter',
    help: 'Period the Success rate page opens with. Users can still change it on the page.',
    frd: 'FR-TR-112',
    usedBy: 'Success rate page: period it opens with',
    type: 'select',
    options: [
      { value: 'this_month', label: 'This month' },
      { value: 'last_30_days', label: 'Last 30 days' },
      { value: 'this_quarter', label: 'This quarter' },
      { value: 'this_financial_year', label: 'This financial year' },
    ],
    default: 'this_month',
  },
  {
    key: 'reports.financialYearStartMonth',
    section: 'reports',
    label: 'Financial year starts in',
    help: 'Decides what the "This financial year" filter covers.',
    frd: 'FR-TR-111',
    usedBy: 'Success rate page: "This financial year" filter',
    type: 'select',
    options: [
      { value: '1', label: 'January' },
      { value: '4', label: 'April' },
      { value: '7', label: 'July' },
      { value: '10', label: 'October' },
    ],
    default: '4',
  },

  // ---- General ------------------------------------------------------------
  {
    key: 'general.timeZone',
    section: 'general',
    label: 'Time zone',
    help: 'Screens show times in the browser’s time zone. Reports use this zone for where a month, quarter or financial year starts.',
    frd: 'FR-CM (general)',
    usedBy: 'Success rate page: start of month, quarter and year',
    type: 'select',
    options: [
      { value: 'Asia/Kolkata', label: 'Asia/Kolkata' },
      { value: 'Asia/Dubai', label: 'Asia/Dubai' },
      { value: 'Asia/Singapore', label: 'Asia/Singapore' },
      { value: 'UTC', label: 'UTC' },
    ],
    default: 'Asia/Kolkata',
  },

  // ---- Transporter check (AI agent, quotations) ---------------------------
  {
    key: 'vetting.historyMonths',
    section: 'vetting',
    label: 'Look at trips from the last',
    help: 'How far back the transporter check reads trip history.',
    frd: 'FR-TR-009',
    usedBy: 'Transporter check on the Quotations and Rate approval steps',
    type: 'number',
    unit: 'months',
    min: 1,
    max: 60,
    default: 12,
  },
  {
    key: 'vetting.lowQuotePercent',
    section: 'vetting',
    label: 'Flag a quote as unusually low when it is below the usual rate on the route by more than',
    help: 'Compared with the average approved rate on the same route and vehicle type. Very low quotes are often followed by backing out.',
    frd: 'FR-TR-009',
    usedBy: 'Transporter check: price check',
    type: 'number',
    unit: '%',
    min: 1,
    max: 90,
    default: 20,
  },
  {
    key: 'vetting.vehicleDetailsHours',
    section: 'vetting',
    label: 'Count it as slow when the vehicle details come later than',
    help: 'Grace time after the rate approval or the start of the loading day, whichever is later. With no booking at all after that, the trip counts as backed out. Cancelled requirements are ignored.',
    frd: 'FR-TR-009',
    usedBy: 'Transporter check: backing out',
    type: 'number',
    unit: 'hours',
    min: 1,
    max: 240,
    default: 24,
  },
  {
    key: 'vetting.podDays',
    section: 'vetting',
    label: 'Count the POD as late when it is verified more than',
    help: 'Days from unloading to the POD being verified.',
    frd: 'FR-TR-009',
    usedBy: 'Transporter check: POD discipline',
    type: 'number',
    unit: 'days',
    min: 1,
    max: 60,
    default: 3,
  },
  {
    key: 'vetting.minReplyRate',
    section: 'vetting',
    label: 'Flag slow responders who reply to fewer than',
    help: 'Share of enquiries answered with a rate (needs at least 3 enquiries).',
    frd: 'FR-TR-009',
    usedBy: 'Transporter check: responsiveness',
    type: 'number',
    unit: '% of enquiries',
    min: 0,
    max: 100,
    default: 50,
  },
  {
    key: 'vetting.inactiveMonths',
    section: 'vetting',
    label: 'Flag transporters with no trip in the last',
    help: 'A long gap since the last trip is worth a phone call before approving.',
    frd: 'FR-TR-009',
    usedBy: 'Transporter check: consistency',
    type: 'number',
    unit: 'months',
    min: 1,
    max: 36,
    default: 4,
  },

  // ---- WhatsApp chat (AI agent) -------------------------------------------
  {
    key: 'whatsapp.managerName',
    section: 'whatsapp',
    label: 'Name transporters are told to call',
    help: 'Shown on WhatsApp when a transporter asks something the AI agent can’t answer, or taps “Call me”. For example: Ravi (transport manager).',
    frd: 'FR-AG (WhatsApp chat)',
    usedBy: 'AI agent: WhatsApp replies to questions and “Call me”',
    type: 'text',
    maxLength: 60,
    default: 'Transport manager',
  },
  {
    key: 'whatsapp.managerPhone',
    section: 'whatsapp',
    label: 'Phone number transporters are told to call',
    help: 'Mobile number with or without +91. When it is empty, AGENT_MANAGER_MOBILE from the server settings file is used; with neither, transporters are told “our team will call you”.',
    frd: 'FR-AG (WhatsApp chat)',
    usedBy: 'AI agent: WhatsApp replies to questions and “Call me”',
    type: 'text',
    format: 'mobile', // checked: a 10-digit Indian mobile, optionally with +91 / 91 / 0 in front
    maxLength: 20,
    allowEmpty: true,
    default: '',
  },

  // ---- Reminder calls (AI agent) -------------------------------------------
  {
    key: 'calls.enabled',
    section: 'calls',
    tbc: true,
    usedBy: 'AI agent: automated reminder calls',
    label: 'Call transporters automatically',
    help: 'Off: nobody is called and WhatsApp works as before.',
    frd: 'FR-TR-170',
    type: 'boolean',
    default: false,
  },
  {
    key: 'calls.pilotOnly',
    section: 'calls',
    tbc: true,
    usedBy: 'AI agent: automated reminder calls',
    label: 'Pilot only',
    help: 'On: only transporters marked “In the pilot” on their page are called. Off: everyone who agreed to be called.',
    frd: 'FR-TR-174',
    type: 'boolean',
    default: true,
  },
  {
    key: 'calls.waitMinutes',
    section: 'calls',
    tbc: true,
    usedBy: 'AI agent: automated reminder calls',
    label: 'Call after no answer for',
    help: 'Counted from the WhatsApp enquiry. Keep it shorter than the time after which quotations are saved.',
    frd: 'FR-TR-130',
    type: 'number',
    unit: 'minutes',
    min: 2,
    max: 720,
    default: 30,
  },
  {
    key: 'calls.maxTries',
    section: 'calls',
    tbc: true,
    usedBy: 'AI agent: automated reminder calls',
    label: 'Tries per load',
    help: 'How many times one load is called about when nobody picks up. An answered call is never repeated.',
    frd: 'FR-TR-151',
    type: 'number',
    unit: 'tries',
    min: 1,
    max: 3,
    default: 2,
  },
  {
    key: 'calls.retryGapMinutes',
    section: 'calls',
    tbc: true,
    usedBy: 'AI agent: automated reminder calls',
    label: 'Wait before the next try',
    help: 'After a call that was not answered or found the line busy.',
    frd: 'FR-TR-151',
    type: 'number',
    unit: 'minutes',
    min: 5,
    max: 240,
    default: 15,
  },
  {
    key: 'calls.from',
    section: 'calls',
    tbc: true,
    usedBy: 'AI agent: automated reminder calls',
    label: 'Call from',
    help: 'A call that is due earlier waits until this time and is checked again.',
    frd: 'FR-TR-134',
    type: 'select',
    options: HALF_HOURS,
    default: '09:00',
  },
  {
    key: 'calls.to',
    section: 'calls',
    tbc: true,
    usedBy: 'AI agent: automated reminder calls',
    label: 'Call until',
    help: 'No call starts at or after this time.',
    frd: 'FR-TR-134',
    type: 'select',
    options: HALF_HOURS,
    default: '19:00',
  },
  {
    key: 'calls.defaultLanguage',
    section: 'calls',
    tbc: true,
    usedBy: 'AI agent: automated reminder calls',
    label: 'Language when none is chosen',
    help: 'Used when a transporter does not press 1, 2 or 3 after being asked twice. It is not saved as their choice.',
    frd: 'FR-TR-143',
    type: 'select',
    options: [
      { value: 'ta', label: 'Tamil' },
      { value: 'te', label: 'Telugu' },
      { value: 'en', label: 'English' },
    ],
    default: 'ta',
  },

  // ---- Daily report -------------------------------------------------------
  {
    key: 'dailyReport.mobile',
    section: 'dailyReport',
    label: 'MD’s WhatsApp number',
    help: 'The report goes to this number. Leave it empty to stop the report.',
    frd: 'Daily report',
    usedBy: 'Daily report: who receives the PDF on WhatsApp',
    type: 'text',
    format: 'mobile',
    maxLength: 20,
    allowEmpty: true,
    default: '',
  },
  {
    key: 'dailyReport.time',
    section: 'dailyReport',
    label: 'Send at',
    help: 'Covers requirements created from midnight until this time. If you save a time that has already passed today, today’s report goes straight away.',
    frd: 'Daily report',
    usedBy: 'Daily report: when the PDF is sent',
    type: 'select',
    options: HALF_HOURS,
    default: '19:00',
  },
]);

export const SETTINGS_BY_KEY = new Map(SETTINGS.map((s) => [s.key, s]));
export const SECTION_KEYS = new Set(SECTIONS.map((s) => s.key));

// Fail fast at start-up if this file is edited into an inconsistent state.
for (const s of SETTINGS) {
  if (!SECTION_KEYS.has(s.section)) throw new Error(`[settings] ${s.key}: unknown section "${s.section}"`);
  if (!s.key.startsWith(`${s.section}.`)) throw new Error(`[settings] ${s.key}: key must start with "${s.section}."`);
}
