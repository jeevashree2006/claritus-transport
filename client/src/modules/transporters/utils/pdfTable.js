/**
 * Reads the vendor table from a PDF (text PDFs, not scans): finds the heading row with "IFSC", takes the
 * column positions from it, and puts every text piece into its column and row. Returns tab separated text
 * that the bank-details import reads like a pasted sheet.
 */

/** Pure part, so it can be tested without a browser. `pages` = [[{ x, y, str }]] */
export function tableFromPdfItems(pages) {
  const out = [];
  let skipped = 0;

  for (const items of pages) {
    const ifsc = items.find((i) => i.str.trim().toUpperCase() === 'IFSC');
    if (!ifsc) continue; // a page without the table

    const labels = {
      sno: (s) => /^s\.?\s?n/i.test(s),
      from: (s) => /^from$/i.test(s),
      transport: (s) => /^transport(er)?$/i.test(s),
      phone: (s) => /^(phone|mobile|whatsapp)/i.test(s),
      holder: (s) => /^account name|^account holder|^beneficiary/i.test(s),
      number: (s) => /^account (number|no)/i.test(s),
      ifsc: (s) => /^ifsc$/i.test(s),
    };
    const headerItems = items.filter((i) => Math.abs(i.y - ifsc.y) <= 14);
    const cols = [];
    for (const [role, test] of Object.entries(labels)) {
      const hit = headerItems.find((i) => test(i.str.trim()));
      if (hit) cols.push({ role, x: hit.x });
    }
    const toCol = headerItems.find((i) => /^to\b/i.test(i.str.trim()));
    if (toCol) cols.push({ role: 'to', x: toCol.x });
    cols.sort((a, b) => a.x - b.x);
    const need = ['sno', 'transport', 'phone', 'holder', 'number', 'ifsc'];
    if (need.some((r) => !cols.some((c) => c.role === r))) continue;

    const snoX = cols.find((c) => c.role === 'sno').x;
    const body = items.filter((i) => i.y < ifsc.y - 14 && i.str.trim());
    const anchors = body.filter((i) => Math.abs(i.x - snoX) <= 6 && /^\d+$/.test(i.str.trim())).sort((a, b) => b.y - a.y);
    if (!anchors.length) continue;

    const records = anchors.map(() => ({}));
    for (const item of body.filter((i) => !anchors.includes(i))) {
      let best = 0;
      anchors.forEach((a, k) => {
        if (Math.abs(a.y - item.y) < Math.abs(anchors[best].y - item.y)) best = k;
      });
      let col = cols[0];
      for (const c of cols) if (c.x <= item.x + 4) col = c;
      (records[best][col.role] ||= []).push(item);
    }

    for (const rec of records) {
      const cell = (role) =>
        (rec[role] || [])
          .sort((a, b) => b.y - a.y || a.x - b.x)
          .map((i) => i.str.trim())
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
      const row = {
        name: cell('transport'),
        phone: cell('phone'),
        holder: cell('holder'),
        number: cell('number'),
        ifsc: cell('ifsc'),
      };
      if (!row.number || row.number === '-') {
        skipped += 1; // the PDF has no bank details for this vendor
        continue;
      }
      out.push(row);
    }
  }

  const clean = (s) => String(s).replace(/[\t\r\n]+/g, ' ');
  const text = ['Transporter', 'Phone', 'Account holder', 'Account number', 'IFSC']
    .join('\t')
    .concat('\n', out.map((r) => [r.name, r.phone, r.holder, r.number, r.ifsc].map(clean).join('\t')).join('\n'));
  return { text, found: out.length, skipped };
}

/** Reads a PDF File in the browser. pdf.js is loaded only when a PDF is chosen. */
export async function readPdfFile(file) {
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjs.getDocument({ data }).promise;
  const pages = [];
  for (let p = 1; p <= doc.numPages; p += 1) {
    const content = await (await doc.getPage(p)).getTextContent();
    pages.push(content.items.filter((i) => 'str' in i).map((i) => ({ x: i.transform[4], y: i.transform[5], str: i.str })));
  }
  return tableFromPdfItems(pages);
}
