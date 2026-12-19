/**
 * Builds the Sales Order as a real PDF file (A4, selectable text) and downloads it.
 * Same content as the on-screen Sales Order card. `data` comes from salesOrderData().
 */
import { jsPDF } from 'jspdf';
import { LOGO_SRC } from '../../../components/ui-kit';

const NAVY = [33, 38, 60]; // --color-secondary
const TEXT = [33, 38, 60]; // --color-text
const MUTED = [108, 113, 138]; // --color-text-muted
const BORDER = [230, 231, 239]; // --color-border
const SOFT = [238, 241, 246]; // --color-neutral-soft
const BG = [247, 247, 250]; // --color-bg

/**
 * The logo (sharp SVG, transparent background) drawn onto the navy header on a canvas,
 * so the PDF header matches the screen. Resolves null if it can't load.
 */
function logoOnNavy() {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      // 240 px tall is sharp at the 12 mm the logo is printed at, and keeps the file small.
      const scale = Math.min(1, 240 / img.naturalHeight);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.naturalWidth * scale);
      canvas.height = Math.round(img.naturalHeight * scale);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = `rgb(${NAVY.join(',')})`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      // The sharp SVG logo has a transparent background: draw it straight onto the navy band.
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve({ url: canvas.toDataURL('image/jpeg', 0.92), ratio: img.naturalWidth / img.naturalHeight });
    };
    img.onerror = () => resolve(null);
    img.src = LOGO_SRC;
  });
}

/**
 * The PDF font (Helvetica) has no rupee sign or minus sign. A string with such a character would be
 * written in another encoding and come out with gaps and missing letters, so they are swapped first.
 */
function plain(value) {
  if (typeof value === 'string')
    return value
      .replace(/₹\s?/g, 'Rs. ')
      .replace(/[−–—]/g, '-')
      .replace(/[‘’]/g, "'")
      .replace(/[“”]/g, '"');
  if (Array.isArray(value)) return value.map(plain);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
  return value;
}

export async function downloadSalesOrderPdf(rawData) {
  const data = plain(rawData);
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  const M = 16; // page margin
  const inner = W - 2 * M;
  let y = M;

  const font = (size, style = 'normal', color = TEXT) => {
    doc.setFont('helvetica', style);
    doc.setFontSize(size);
    doc.setTextColor(...color);
  };

  // ---- Header band: logo + "Sales Order" + DRAFT
  const headH = 22;
  doc.setFillColor(...NAVY);
  doc.roundedRect(M, y, inner, headH, 2, 2, 'F');
  const logo = await logoOnNavy();
  if (logo) {
    const h = 12;
    try {
      doc.addImage(logo.url, 'JPEG', M + 6, y + (headH - h) / 2, h * logo.ratio, h);
    } catch {
      font(16, 'bold', [255, 255, 255]);
      doc.text('CLARITAS', M + 6, y + 13.5);
    }
  } else {
    font(16, 'bold', [255, 255, 255]);
    doc.text('CLARITAS', M + 6, y + 13.5);
  }
  font(16, 'bold', [255, 255, 255]);
  doc.text('SALES ORDER', M + inner - 6, y + 10, { align: 'right', charSpace: 0.6 });
  font(9, 'normal', [200, 204, 222]);
  doc.text(String(data.meta[1][1] || ''), M + inner - 6, y + 16, { align: 'right' });
  y += headH;

  // ---- Summary row: three cells
  const metaH = 16;
  doc.setDrawColor(...BORDER);
  doc.setLineWidth(0.3);
  doc.rect(M, y, inner, metaH, 'S');
  const cellW = inner / 3;
  data.meta.forEach(([label, value], i) => {
    const x = M + i * cellW;
    if (i) doc.line(x, y, x, y + metaH);
    font(7.5, 'normal', MUTED);
    doc.text(label, x + 5, y + 6);
    font(10.5, 'bold');
    doc.text(String(value || '—'), x + 5, y + 12);
  });
  y += metaH;

  // ---- Dispatch | Delivery sections
  const sections = data.sections;
  const colW = (inner - 12 - 8) / 2; // 6 mm padding on each side, 8 mm between the two columns
  const rowH = 7.5;
  const secTop = y + 8;
  const rowsMax = Math.max(...sections.map((s) => s.rows.length));
  const boxH = 8 + 6 + rowsMax * rowH + 4;
  doc.rect(M, y, inner, boxH, 'S');
  sections.forEach((s, i) => {
    const x = M + 6 + i * (colW + 8);
    font(7.5, 'bold', MUTED);
    doc.text(s.title.toUpperCase(), x, secTop);
    s.rows.forEach(([label, value], j) => {
      const ry = secTop + 7 + j * rowH;
      font(9.5, 'normal', MUTED);
      doc.text(label, x, ry);
      font(9.5, 'bold');
      doc.text(String(value || '—'), x + colW, ry, { align: 'right' });
      if (j < s.rows.length - 1) {
        doc.setDrawColor(...BORDER);
        doc.setLineDashPattern([0.8, 0.8], 0);
        doc.line(x, ry + 2.8, x + colW, ry + 2.8);
        doc.setLineDashPattern([], 0);
      }
    });
  });
  y += boxH;

  // ---- Items table: freight and each deduction, with its reason
  const money = (n) => `Rs. ${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const signed = (n) => (n < 0 ? `- ${money(-n)}` : money(n));
  const PAGE_H = doc.internal.pageSize.getHeight();
  const ensure = (h) => {
    if (y + h > PAGE_H - M) {
      doc.addPage();
      y = M;
    }
  };
  const hasAmounts = data.items.some((it) => it.amount !== undefined);
  const amountX = M + inner - 5;
  const qtyX = hasAmounts ? M + inner - 48 : M + inner - 5;

  const thH = 8;
  ensure(thH + 12);
  doc.setFillColor(...SOFT);
  doc.rect(M, y, inner, thH, 'F');
  doc.setDrawColor(...BORDER);
  doc.rect(M, y, inner, thH, 'S');
  font(7.5, 'bold', MUTED);
  doc.text('#', M + 5, y + 5.3);
  doc.text('ITEM & DESCRIPTION', M + 15, y + 5.3);
  doc.text('QUANTITY', qtyX, y + 5.3, { align: 'right' });
  if (hasAmounts) doc.text('AMOUNT', amountX, y + 5.3, { align: 'right' });
  y += thH;
  const descW = qtyX - (M + 15) - 24;
  data.items.forEach((item, i) => {
    const name = doc.splitTextToSize(String(item.description), descW);
    font(8, 'normal', MUTED);
    const note = item.note ? doc.splitTextToSize(item.note, descW) : [];
    const h = 5 + name.length * 4.6 + note.length * 4 + 3;
    ensure(h);
    doc.setDrawColor(...BORDER);
    doc.rect(M, y, inner, h, 'S');
    font(10, 'normal');
    doc.text(String(i + 1), M + 5, y + 6.5);
    font(10, 'bold');
    doc.text(name, M + 15, y + 6.5);
    if (note.length) {
      font(8, 'normal', MUTED);
      doc.text(note, M + 15, y + 6.5 + name.length * 4.6);
    }
    font(10, 'normal');
    if (item.quantity) doc.text(String(item.quantity), qtyX, y + 6.5, { align: 'right' });
    if (hasAmounts && item.amount !== undefined) {
      font(10, 'bold', item.amount < 0 ? [192, 57, 43] : TEXT);
      doc.text(signed(item.amount), amountX, y + 6.5, { align: 'right' });
    }
    y += h;
  });

  // ---- Payment summary: freight, advance, final amount, balance
  if (data.summary?.length) {
    y += 6;
    const sumW = 100;
    const sx = M + inner - sumW;
    data.summary.forEach((row, idx) => {
      const last = idx === data.summary.length - 1;
      const h = row.note ? 11 : 8;
      ensure(h + 2);
      if (last) {
        y += 2;
        doc.setFillColor(...NAVY);
        doc.roundedRect(sx - 3, y, sumW + 6, 10, 1.5, 1.5, 'F');
        font(11, 'bold', [255, 255, 255]);
        doc.text(row.label, sx, y + 6.6);
        doc.text(money(row.amount), sx + sumW, y + 6.6, { align: 'right' });
        y += 10;
        return;
      }
      doc.setDrawColor(...BORDER);
      doc.line(sx, y + h, sx + sumW, y + h);
      font(row.strong ? 10.5 : 9.5, row.strong ? 'bold' : 'normal', row.strong ? TEXT : MUTED);
      doc.text(row.label, sx, y + 5.5);
      font(row.strong ? 11 : 9.5, 'bold');
      doc.text(money(row.amount), sx + sumW, y + 5.5, { align: 'right' });
      if (row.note) {
        font(7.5, 'normal', MUTED);
        doc.text(row.note, sx, y + 9.3);
      }
      y += h;
    });

    // Amount in words + status, full width under the totals
    y += 6;
    ensure(16);
    doc.setFillColor(...SOFT);
    doc.roundedRect(M, y, inner, 13, 1.5, 1.5, 'F');
    font(7, 'bold', MUTED);
    doc.text('AMOUNT IN WORDS (FREIGHT AFTER DEDUCTIONS)', M + 5, y + 5);
    font(9.5, 'bold');
    doc.text(data.words || '', M + 5, y + 10.2);
    if (data.status) {
      const colors = { paid: [27, 122, 71], part: [138, 90, 0], pending: [178, 58, 46] };
      font(9, 'bold', colors[data.status.tone] || MUTED);
      doc.text(data.status.label.toUpperCase(), M + inner - 5, y + 7.6, { align: 'right' });
    }
    y += 13;
  }

  // ---- Payments made
  if (data.payments?.length) {
    y += 8;
    ensure(10 + data.payments.length * 8);
    font(7.5, 'bold', MUTED);
    doc.text('PAYMENTS MADE', M, y);
    y += 3;
    data.payments.forEach((p) => {
      ensure(8);
      doc.setDrawColor(...BORDER);
      doc.rect(M, y, inner, 8, 'S');
      font(9.5, 'bold');
      doc.text(p.label, M + 5, y + 5.4);
      font(9, 'normal', MUTED);
      doc.text(`${p.date}   UTR ${p.utr}`, M + 50, y + 5.4);
      font(9.5, 'bold');
      doc.text(money(p.amount), M + inner - 5, y + 5.4, { align: 'right' });
      y += 8;
    });
  }

  // ---- Signatures
  y += 16;
  ensure(30);
  const half = (inner - 20) / 2;
  [['Prepared by', 'Claritas Transport'], ['Authorised signatory', data.company]].forEach(([label, name], i) => {
    const x = M + i * (half + 20);
    doc.setDrawColor(...MUTED);
    doc.line(x, y, x + half, y);
    font(7.5, 'normal', MUTED);
    doc.text(label, x, y + 4.5);
    font(9.5, 'bold');
    doc.text(String(name || ''), x, y + 9.5);
  });
  y += 16;

  // ---- Footer note

  const note = doc.splitTextToSize(data.footer, inner - 10);
  const noteH = note.length * 4 + 6;
  ensure(noteH);
  doc.setFillColor(...BG);
  doc.rect(M, y, inner, noteH, 'F');
  font(8, 'normal', MUTED);
  doc.text(note, M + 5, y + 5.5);

  doc.save(data.fileName);
}
