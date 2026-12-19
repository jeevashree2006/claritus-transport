/**
 * Reads a bank-details sheet pasted from Excel (tab separated) or saved as CSV,
 * and checks every row the same way the server does.
 * Columns are found by their heading: Code, Transporter, Account holder / Account name, Bank name,
 * Account number, IFSC. Bank name may be left out: the server fills it from the IFSC.
 */

const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const ACCOUNT_RE = /^\d{9,18}$/;

/** Splits text into rows of cells. Handles "quoted, cells" and picks the tab, semicolon or comma used. */
export function parseTable(input) {
  const raw = String(input || '').replace(/^\uFEFF/, '');
  const firstLine = raw.split(/\r?\n/).find((l) => l.trim()) || '';
  const count = (ch) => firstLine.split(ch).length - 1;
  const delimiter = [['\t', count('\t')], [';', count(';')], [',', count(',')]].sort((a, b) => b[1] - a[1])[0][0];

  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (quoted) {
      if (ch === '"' && raw[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && raw[i + 1] === '\n') i += 1;
      row.push(cell);
      cell = '';
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const nameKey = (s) => String(s || '').toUpperCase().replace(/\s+/g, ' ').trim();

/** Which column holds what, from the heading row. */
function findColumns(header) {
  const roles = {};
  const rules = [
    ['ifsc', (h) => h.includes('ifsc')],
    ['accountNumber', (h) => h.includes('number') || h.includes('account no') || h === 'a c no' || h.includes('acc no')],
    ['accountHolder', (h) => h.includes('holder') || h.includes('account name') || h.includes('beneficiary')],
    ['code', (h) => h.includes('code')],
    ['phone', (h) => h.includes('phone') || h.includes('mobile') || h.includes('whatsapp')],
    ['bankName', (h) => h.includes('bank')],
    ['name', (h) => h.includes('transport') || h === 'name' || h.includes('vendor')],
  ];
  header.forEach((cell, index) => {
    const h = norm(cell);
    const rule = rules.find(([role, test]) => roles[role] === undefined && test(h));
    if (rule) roles[rule[0]] = index;
  });
  return roles;
}

/**
 * @param text           pasted text or CSV file content
 * @param transporters   [{ code, name, mobile, whatsapp }] to find a transporter by phone or name when the sheet has no code
 * @returns { rows, problem } rows: [{ line, code, name, accountHolder, bankName, accountNumber, ifsc, error }]
 */
export function readBankSheet(text, transporters) {
  const table = parseTable(text);
  if (table.length < 2) return { rows: [], problem: 'Paste the heading row and at least one row below it.' };
  const cols = findColumns(table[0]);
  if (cols.accountNumber === undefined || cols.ifsc === undefined)
    return { rows: [], problem: 'The heading row needs "Account number" and "IFSC" columns.' };
  if (cols.code === undefined && cols.name === undefined && cols.phone === undefined)
    return { rows: [], problem: 'The heading row needs a "Code", "Transporter" or "Phone" column.' };

  const byName = new Map(transporters.map((t) => [nameKey(t.name), t]));
  const byCode = new Map(transporters.map((t) => [t.code, t]));
  const last10 = (s) => String(s || '').replace(/\D/g, '').slice(-10);
  const byPhone = new Map();
  for (const t of transporters) for (const p of [t.mobile, t.whatsapp]) if (last10(p).length === 10) byPhone.set(last10(p), t);
  const seen = new Set();
  const cell = (r, role) => (cols[role] === undefined ? '' : String(r[cols[role]] ?? '').trim());

  const rows = table.slice(1).map((r, i) => {
    let code = cell(r, 'code').toUpperCase().replace(/\s+/g, '');
    const typedName = cell(r, 'name');
    if (!/^TR\d+$/.test(code)) {
      const phone = last10(cell(r, 'phone'));
      code = (phone.length === 10 && byPhone.get(phone)?.code) || byName.get(nameKey(typedName))?.code || '';
    }
    const transporter = byCode.get(code);
    const accountNumber = cell(r, 'accountNumber').replace(/\s+/g, '');
    const ifsc = cell(r, 'ifsc').toUpperCase().replace(/\s+/g, '');
    const accountHolder = cell(r, 'accountHolder');
    const bankName = cell(r, 'bankName');

    let error = '';
    if (!code || !transporter) error = typedName ? `No transporter named "${typedName}"` : 'Transporter not found';
    else if (seen.has(code)) error = 'Appears twice in the sheet';
    else if (!accountHolder) error = 'Account holder name is missing';
    else if (/e\+/i.test(accountNumber)) error = 'Excel turned the account number into a short form. Format that column as Text and type it again';
    else if (!ACCOUNT_RE.test(accountNumber)) error = 'Account number must be 9 to 18 digits';
    else if (!IFSC_RE.test(ifsc)) error = 'IFSC is not valid (like HDFC0001234)';
    if (code) seen.add(code);
    return { line: i + 2, code, name: transporter?.name || typedName, accountHolder, bankName, accountNumber, ifsc, error };
  });
  return { rows, problem: '' };
}
