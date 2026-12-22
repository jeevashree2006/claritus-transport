/**
 * The daily requirements report as a PDF (A4 landscape), in the style of the Sales Order: navy letterhead with
 * the logo, a summary, the number at each stage, then the requirements table.
 * Uses the PDF's built-in font, which has English letters only: "₹" is written "Rs." and other scripts are dropped.
 */
import { readFileSync } from 'node:fs';
import PDFDocument from 'pdfkit';
import { STAGES } from '../requirements/requirements.stages.js';

const COMPANY = 'Claritas Recyclers Private Limited';
const MARGIN = 34;
const NAVY = '#21263c';
const TEXT = '#21263c';
const MUTED = '#6c718a';
const BORDER = '#dcdee8';
const SOFT = '#f4f5f9';
const STATE_COLORS = { open: '#1d4f91', closed: '#1b7a43', cancelled: '#b3261e' };
const BOLD = 'Helvetica-Bold';
const REGULAR = 'Helvetica';

// The logo as vector shapes (a copy of client/public/brand/claritas-logo-sharp.svg), sharp at any size.
const LOGO = { width: 898, height: 222 };
const LOGO_PATHS = [...readFileSync(new URL('./logo.svg', import.meta.url), 'utf8').matchAll(/<path\b[^>]*>/g)].map(([tag]) => ({
  fill: /\bfill="([^"]+)"/.exec(tag)?.[1] || '#ffffff',
  d: /\bd="([^"]+)"/.exec(tag)[1],
}));

// Each cell is a main line and, for some, a smaller second line. Widths add up to the page's inner width.
const COLUMNS = [
  { title: 'S.No', width: 38, align: 'center', cell: (_r, i) => [i + 1] },
  { title: 'Requirement', width: 70, bold: true, cell: (r) => [r.requirementNo] },
  { title: 'Route', width: 112, cell: (r) => [r.from, `to ${r.to}`] },
  { title: 'Material', width: 110, cell: (r) => [r.material, `${r.quantity} - ${r.vehicleType}`] },
  { title: 'Loading date', width: 66, cell: (r) => [r.loadingDate] },
  { title: 'Transporter', width: 104, cell: (r) => [r.transporter, r.vehicleNo] },
  { title: 'Rate (Rs.)', width: 58, align: 'right', cell: (r) => [r.rate] },
  { title: 'Current stage', width: 82, stage: true, cell: (r) => [r.stage, r.step] },
  { title: 'Last update', width: 134, cell: (r) => [r.update, r.updateTime] },
];

/** Text the built-in font can print. */
export const printable = (value) =>
  String(value ?? '')
    .replace(/₹\s?/g, 'Rs. ')
    .replace(/[→➜]/g, 'to')
    .replace(/[−–—]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^\x20-\x7e\u00a0-\u00ff•]/g, '')
    .replace(/ +/g, ' ')
    .trim();

/** `report` comes from collectReport(). Resolves to a Buffer. */
export function buildReportPdf(report) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      layout: 'landscape',
      margin: MARGIN,
      bufferPages: true,
      info: { Title: `Daily Requirements Report - ${report.dateLabel}`, Author: COMPANY },
    });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const width = doc.page.width - MARGIN * 2;
    const right = MARGIN + width;
    const bottom = doc.page.height - MARGIN - 20; // room for the footer
    let y = MARGIN;

    /** One line of text that never wraps or moves the page on. */
    const line = (text, x, top, { size = 9, font = REGULAR, color = TEXT, w, align } = {}) =>
      doc.font(font).fontSize(size).fillColor(color).text(text, x, top, { width: w, align, lineBreak: false });

    const heading = (text) => {
      line(text.toUpperCase(), MARGIN, y, { size: 8.5, font: BOLD, color: MUTED });
      y += 15;
    };

    // ---- Letterhead
    const bandHeight = 58;
    doc.rect(MARGIN, y, width, bandHeight).fill(NAVY);
    const scale = 38 / LOGO.height;
    doc.save().translate(MARGIN + 14, y + 10).scale(scale);
    for (const p of LOGO_PATHS) doc.path(p.d).fill(p.fill, 'even-odd');
    doc.restore();
    line('DAILY REQUIREMENTS REPORT', MARGIN, y + 15, { size: 15, font: BOLD, color: '#ffffff', w: width - 16, align: 'right' });
    line(COMPANY, MARGIN, y + 35, { size: 9, color: '#c8ccde', w: width - 16, align: 'right' });
    y += bandHeight;

    // ---- Report details
    const details = [
      ['Report date', report.dateLabel],
      ['Period covered', `12:00 am to ${report.timeLabel}`],
      ['Included', 'Requirements created on this day'],
    ];
    doc.rect(MARGIN, y, width, 36).lineWidth(0.7).strokeColor(BORDER).stroke();
    details.forEach(([label, value], i) => {
      const x = MARGIN + (i * width) / details.length;
      if (i) doc.moveTo(x, y).lineTo(x, y + 36).strokeColor(BORDER).stroke();
      line(label, x + 14, y + 8, { size: 7.5, color: MUTED });
      line(printable(value), x + 14, y + 19, { size: 10.5, font: BOLD });
    });
    y += 36 + 16;

    // ---- Summary
    /** A row of boxes, each a number over its label. */
    const boxes = (items, { height, numberSize }) => {
      const w = width / items.length;
      doc.rect(MARGIN, y, width, height).fill(SOFT);
      items.forEach(({ label, value, color = TEXT }, i) => {
        const x = MARGIN + i * w;
        line(String(value), x, y + 8, { size: numberSize, font: BOLD, color, w, align: 'center' });
        line(label, x, y + height - 15, { size: 8, color: MUTED, w, align: 'center' });
        if (i) doc.moveTo(x, y + 8).lineTo(x, y + height - 8).lineWidth(0.7).strokeColor(BORDER).stroke();
      });
      y += height + 16;
    };
    const { totals } = report;
    heading('Summary');
    boxes(
      [
        { label: 'Created today', value: totals.all },
        { label: 'In progress', value: totals.open, color: STATE_COLORS.open },
        { label: 'Completed', value: totals.closed, color: STATE_COLORS.closed },
        { label: 'Cancelled', value: totals.cancelled, color: totals.cancelled ? STATE_COLORS.cancelled : TEXT },
      ],
      { height: 44, numberSize: 16 }
    );

    if (totals.open) {
      heading('In progress, by stage');
      // Stage 1 is done as soon as a requirement exists, so nothing waits there.
      boxes(
        STAGES.slice(1).map((s) => ({ label: s.label, value: report.byStage[s.no] || 0, color: report.byStage[s.no] ? TEXT : '#b4b8c8' })),
        { height: 38, numberSize: 12 }
      );
    }

    // ---- Requirements
    heading('Requirement details');
    if (!report.rows.length) {
      doc.rect(MARGIN, y, width, 40).lineWidth(0.7).strokeColor(BORDER).stroke();
      line('No requirement was created today.', MARGIN, y + 15, { size: 10, w: width, align: 'center' });
    } else {
      const PAD = 6;
      const HEAD_HEIGHT = 22;
      const drawHead = () => {
        doc.rect(MARGIN, y, width, HEAD_HEIGHT).fill(NAVY);
        let x = MARGIN;
        for (const c of COLUMNS) {
          line(c.title, x + PAD, y + 7, { size: 8.5, font: BOLD, color: '#ffffff', w: c.width - PAD * 2, align: c.align });
          x += c.width;
        }
        y += HEAD_HEIGHT;
      };
      const mainFont = (c) => doc.font(c.bold || c.stage ? BOLD : REGULAR).fontSize(8.5);
      const subFont = () => doc.font(REGULAR).fontSize(7.5);

      const cellsOf = (row, i) =>
        COLUMNS.map((c) => {
          const [main, sub] = c.cell(row, i).map(printable);
          const w = c.width - PAD * 2;
          const mainHeight = mainFont(c).heightOfString(main || '-', { width: w });
          return { main: main || '-', sub, w, mainHeight, height: mainHeight + (sub ? 2 + subFont().heightOfString(sub, { width: w }) : 0) };
        });
      const rowHeight = (cells) => Math.max(...cells.map((c) => c.height)) + 13;

      if (y + HEAD_HEIGHT + rowHeight(cellsOf(report.rows[0], 0)) > bottom) {
        doc.addPage();
        y = MARGIN;
      }
      drawHead();
      report.rows.forEach((row, i) => {
        const cells = cellsOf(row, i);
        const height = rowHeight(cells);
        if (y + height > bottom) {
          doc.addPage();
          y = MARGIN;
          drawHead();
        }
        if (i % 2) doc.rect(MARGIN, y, width, height).fill(SOFT);
        let x = MARGIN;
        cells.forEach((cell, k) => {
          const c = COLUMNS[k];
          const options = { width: cell.w, align: c.align };
          mainFont(c).fillColor(c.stage ? STATE_COLORS[row.state] : TEXT).text(cell.main, x + PAD, y + 7, options);
          if (cell.sub) subFont().fillColor(MUTED).text(cell.sub, x + PAD, y + 9 + cell.mainHeight, options);
          x += c.width;
        });
        doc.rect(MARGIN, y, width, height).lineWidth(0.5).strokeColor(BORDER).stroke();
        y += height;
      });
    }

    // ---- Footer on every page
    const pages = doc.bufferedPageRange().count;
    for (let p = 0; p < pages; p += 1) {
      doc.switchToPage(p);
      doc.page.margins.bottom = 0; // otherwise text this low would start a new page
      const top = doc.page.height - MARGIN - 8;
      doc.moveTo(MARGIN, top).lineTo(right, top).lineWidth(0.7).strokeColor(BORDER).stroke();
      line(`${COMPANY}  |  Daily Requirements Report  |  ${report.dateLabel}`, MARGIN, top + 7, { size: 7.5, color: MUTED });
      line('System-generated report', MARGIN, top + 7, { size: 7.5, color: MUTED, w: width, align: 'center' });
      line(`Page ${p + 1} of ${pages}`, MARGIN, top + 7, { size: 7.5, color: MUTED, w: width, align: 'right' });
    }
    doc.end();
  });
}
