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
 * The official logo has a black background; on screen it is blended onto the navy header.
 * Do the same on a canvas so the PDF header looks identical. Resolves null if it can't load.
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
      ctx.globalCompositeOperation = 'lighten';
      ctx.filter = 'contrast(1.25) brightness(1.1)';
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve({ url: canvas.toDataURL('image/jpeg', 0.92), ratio: img.naturalWidth / img.naturalHeight });
    };
    img.onerror = () => resolve(null);
    img.src = LOGO_SRC;
  });
}

export async function downloadSalesOrderPdf(data) {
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
    doc.addImage(logo.url, 'JPEG', M + 6, y + (headH - h) / 2, h * logo.ratio, h);
  } else {
    font(16, 'bold', [255, 255, 255]);
    doc.text('CLARITAS', M + 6, y + 13.5);
  }
  // DRAFT pill (right), then the title to its left
  font(7, 'bold', [180, 185, 203]);
  const pill = 'DRAFT';
  const pillW = doc.getTextWidth(pill) + 6;
  const pillX = M + inner - 6 - pillW;
  doc.setDrawColor(120, 126, 150);
  doc.setLineWidth(0.3);
  doc.roundedRect(pillX, y + headH / 2 - 3, pillW, 6, 3, 3, 'S');
  doc.text(pill, pillX + 3, y + headH / 2 + 1.1);
  font(17, 'bold', [255, 255, 255]);
  doc.text('Sales Order', pillX - 4, y + headH / 2 + 2.2, { align: 'right' });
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

  // ---- Items table
  const tableX = M;
  const thH = 8;
  doc.setFillColor(...SOFT);
  doc.rect(tableX, y, inner, thH, 'F');
  doc.setDrawColor(...BORDER);
  doc.rect(tableX, y, inner, thH, 'S');
  font(7.5, 'bold', MUTED);
  doc.text('#', tableX + 5, y + 5.3);
  doc.text('ITEM & DESCRIPTION', tableX + 15, y + 5.3);
  doc.text('QUANTITY', tableX + inner - 5, y + 5.3, { align: 'right' });
  y += thH;
  data.items.forEach((item, i) => {
    const h = 10;
    doc.rect(tableX, y, inner, h, 'S');
    font(10, 'normal');
    doc.text(String(i + 1), tableX + 5, y + 6.5);
    doc.text(doc.splitTextToSize(item.description, inner - 70)[0], tableX + 15, y + 6.5);
    doc.text(item.quantity, tableX + inner - 5, y + 6.5, { align: 'right' });
    y += h;
  });

  // ---- Footer note
  y += 6;
  doc.setFillColor(...BG);
  const note = doc.splitTextToSize(data.footer, inner - 10);
  const noteH = note.length * 4 + 6;
  doc.rect(M, y, inner, noteH, 'F');
  font(8, 'normal', MUTED);
  doc.text(note, M + 5, y + 5.5);

  doc.save(data.fileName);
}
