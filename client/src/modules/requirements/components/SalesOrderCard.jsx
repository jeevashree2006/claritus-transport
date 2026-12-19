/**
 * Sales Order for a booked requirement (shown from Stage 5 Booking onwards).
 * Uses only data the app already has: booking (vehicle, transporter, driver), route,
 * material and quantity. Customer, rate, HSN and GST are added in Zoho Books.
 * Zoho Books sync is on hold until write access is available.
 */
import { useState } from 'react';
import { Download, FileText, Printer } from 'lucide-react';
import { Alert, Badge, Button, Card, Logo } from '../../../components/ui-kit';
import { formatDate, formatMoney, formatNumber } from '../utils/format';
import { amountInWords } from '../utils/amountWords';
import './SalesOrderCard.css';

/** Booking time -> "12-12-2026" (local date, as on the Zoho sales order). */
function orderDate(value) {
  const d = value ? new Date(value) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`;
}

const tonnes = (n) => `${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 3 })} t`;
const dayOf = (v) => (v ? formatDate(String(v).slice(0, 10)) : '');

/**
 * What is being paid for: the freight, each deduction with its reason, then the advance and the final amount.
 * Numbers only (negative = deducted), so the card and the PDF can format them their own way.
 */
function paymentLines(r) {
  const s = r.settlement;
  if (!s) return { items: [{ description: r.material, quantity: `${formatNumber(Math.round(r.quantityTonnes * 1000))} kg` }], summary: [], payments: [], status: null, words: '' };

  const items = [];
  if (s.checked) {
    const extra = s.extraTonnes;
    items.push({
      description: r.material,
      note: `Loaded ${tonnes(s.actualTonnes)} at ${formatMoney(s.perTonne)} per tonne${extra ? ` (booked ${tonnes(s.plannedTonnes)}, ${extra > 0 ? '+' : ''}${tonnes(extra)})` : ''}`,
      quantity: `${formatNumber(Math.round(s.actualTonnes * 1000))} kg`,
      amount: s.grossRate,
    });
    if (s.tarpaulinAmount > 0)
      items.push({ description: 'Less: Tarpaulin', note: `${tonnes(s.tarpaulinTonnes)} taken off, freight paid on ${tonnes(s.payableTonnes)}`, quantity: tonnes(s.tarpaulinTonnes), amount: -s.tarpaulinAmount });
    if (s.loadingCharge > 0)
      items.push({ description: 'Less: Loading charge', note: r.vehicleType?.name ? `For a ${r.vehicleType.name} vehicle` : 'By vehicle type', amount: -s.loadingCharge });
  } else {
    items.push({
      description: r.material,
      note: `Approved freight for ${tonnes(r.quantityTonnes)}`,
      quantity: `${formatNumber(Math.round(r.quantityTonnes * 1000))} kg`,
      amount: s.approvedRate,
    });
  }
  if (s.damage > 0) items.push({ description: 'Less: Damage', note: 'Damage found at delivery', amount: -s.damage });

  const advance = r.payments.find((p) => p.type === 'advance');
  const final = r.payments.find((p) => p.type !== 'advance');
  const summary = [{ label: 'Freight after deductions', amount: s.payable, strong: true }];
  if (s.checked) {
    const advanceAmount = advance ? advance.amount : s.advanceAmount;
    const finalAmount = Math.max(Math.round((s.payable - advanceAmount) * 100) / 100, 0);
    summary.push({
      label: 'Advance',
      note: advance ? `Paid ${dayOf(advance.paidAt)} · UTR ${advance.utr}` : 'To be paid after booking',
      amount: advanceAmount,
    });
    summary.push({
      label: 'Final amount',
      note: final ? `Paid ${dayOf(final.paidAt)} · UTR ${final.utr}` : r.delivery ? 'Due now, delivery is confirmed' : s.heldBalance > 0 ? 'Held back until delivery is confirmed' : 'Paid after delivery',
      amount: finalAmount,
    });
  }
  summary.push({ label: 'Paid so far', amount: s.paid });
  summary.push({ label: 'Balance to pay', amount: s.balance, strong: true });

  const status = s.paid > 0 && s.balance <= 0 ? { label: 'Paid in full', tone: 'paid' } : s.paid > 0 ? { label: 'Part paid', tone: 'part' } : { label: 'Payment pending', tone: 'pending' };
  const words = amountInWords(s.payable);

  const payments = r.payments.map((p) => ({
    label: p.type === 'advance' ? 'Advance' : 'Final payment',
    date: dayOf(p.paidAt),
    utr: p.utr,
    amount: p.amount,
  }));
  return { items, summary, payments, status, words };
}

/** "− ₹1,125" for a deduction, "₹45,000" otherwise. */
const signed = (n) => (n < 0 ? `− ${formatMoney(-n)}` : formatMoney(n));

/** Everything the card and the PDF show, in one place so both always match. */
function salesOrderData(r) {
  const b = r.booking;
  const pay = paymentLines(r);
  return {
    meta: [
      ['Sales order no.', r.salesOrderRef || 'Pending'],
      ['Requirement', r.requirementNo],
      ['Order date', orderDate(b.bookedAt)],
    ],
    sections: [
      {
        title: 'Dispatch',
        rows: [
          ['Despatch through', b.transporterName],
          ['Vehicle no.', b.vehicleNo],
          ['Driver', b.driverName],
          ['Driver mobile', `+91 ${b.driverMobile}`],
        ],
      },
      {
        title: 'Delivery',
        rows: [
          ['Loading from', r.from.name],
          ['Destination', r.to.name],
          ['Distance', r.distanceKm ? `${formatNumber(r.distanceKm)} km` : ''],
          ['Loading date', formatDate(r.loadingDate)],
        ],
      },
    ],
    items: pay.items,
    summary: pay.summary,
    payments: pay.payments,
    status: pay.status,
    words: pay.words,
    company: 'Claritas Recyclers Private Limited',
    footer: `Generated by Claritas Transport for ${r.requirementNo}. Customer, rate and taxes are added in Zoho Books. This is a computer-generated document.`,
    fileName: `Sales-Order-${r.requirementNo}.pdf`,
  };
}

function Section({ title, rows }) {
  return (
    <section className="so-section">
      <h4 className="so-section__title">{title}</h4>
      <dl className="so-rows">
        {rows.map(([label, value]) => (
          <div key={label} className="so-row">
            <dt>{label}</dt>
            <dd>{value || '—'}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export default function SalesOrderCard({ requirement: r }) {
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState('');
  if (!r.booking) return null;

  const data = salesOrderData(r);
  const hasAmounts = data.items.some((i) => i.amount !== undefined);

  const download = async () => {
    setDownloading(true);
    setError('');
    try {
      // Loaded only when needed, so the PDF library doesn't slow down the page.
      const { downloadSalesOrderPdf } = await import('../utils/salesOrderPdf');
      await downloadSalesOrderPdf(data);
    } catch (e) {
      const stale = /dynamically imported|import/i.test(String(e?.message));
      setError(
        stale
          ? 'A newer version of the app was released. Refresh the page (Ctrl+Shift+R) and download again.'
          : 'Couldn’t create the PDF. Try again, or use Print and choose “Save as PDF”.'
      );
    } finally {
      setDownloading(false);
    }
  };

  return (
    <Card
      className="so-card"
      title="Sales order"
      icon={FileText}
      action={
        <div className="so-actions">
          <Button variant="primary" size="sm" icon={Download} onClick={download} disabled={downloading}>
            {downloading ? 'Preparing…' : 'Download PDF'}
          </Button>
          <Button variant="secondary" size="sm" icon={Printer} onClick={() => window.print()}>
            Print
          </Button>
        </div>
      }
    >
      <div className="so-status">
        <Badge tone="warning">Zoho Books sync on hold</Badge>
        <span className="so-status__note">Saved here only. It will be sent to Zoho Books once write access is enabled.</span>
      </div>

      {error && <Alert tone="danger">{error}</Alert>}

      <article className="so-doc" aria-label={`Sales order for ${r.requirementNo}`}>
        <header className="so-doc__head">
          <Logo variant="full" size="md" className="so-doc__logo" />
          <div className="so-doc__title">
            <h3>Sales Order</h3>
            <span>{data.meta[1][1]}</span>
          </div>
        </header>

        <div className="so-meta">
          {data.meta.map(([label, value]) => (
            <div key={label}>
              <span>{label}</span>
              <strong>{value}</strong>
            </div>
          ))}
        </div>

        <div className="so-grid">
          {data.sections.map((s) => (
            <Section key={s.title} title={s.title} rows={s.rows} />
          ))}
        </div>

        <table className="so-items">
          <thead>
            <tr>
              <th className="so-items__no">#</th>
              <th>Item &amp; description</th>
              <th className="so-items__qty">Quantity</th>
              {hasAmounts && <th className="so-items__qty">Amount</th>}
            </tr>
          </thead>
          <tbody>
            {data.items.map((item, i) => (
              <tr key={i}>
                <td className="so-items__no">{i + 1}</td>
                <td>
                  <strong className="so-items__name">{item.description}</strong>
                  {item.note && <span className="so-items__note">{item.note}</span>}
                </td>
                <td className="so-items__qty">{item.quantity || ''}</td>
                {hasAmounts && <td className={`so-items__qty${item.amount < 0 ? ' so-items__minus' : ''}`}>{signed(item.amount)}</td>}
              </tr>
            ))}
          </tbody>
        </table>

        {data.summary.length > 0 && (
          <div className="so-total">
            <dl className="so-sum">
              {data.summary.map((row) => (
                <div key={row.label} className={`so-sum__row${row.strong ? ' so-sum__row--strong' : ''}`}>
                  <dt>
                    {row.label}
                    {row.note && <span>{row.note}</span>}
                  </dt>
                  <dd>{formatMoney(row.amount)}</dd>
                </div>
              ))}
            </dl>
            <div className="so-total__words">
              <div>
                <small>Amount in words (freight after deductions)</small>
                <strong>{data.words}</strong>
              </div>
              {data.status && <span className={`so-pill so-pill--${data.status.tone}`}>{data.status.label}</span>}
            </div>
          </div>
        )}

        {data.payments.length > 0 && (
          <div className="so-paid">
            <h4 className="so-section__title">Payments made</h4>
            {data.payments.map((p, i) => (
              <div key={i} className="so-paid__row">
                <strong>{p.label}</strong>
                <span>
                  {p.date} · UTR {p.utr}
                </span>
                <b>{formatMoney(p.amount)}</b>
              </div>
            ))}
          </div>
        )}

        <div className="so-sign">
          <div>
            <span>Prepared by</span>
            <strong>Claritas Transport</strong>
          </div>
          <div>
            <span>Authorised signatory</span>
            <strong>{data.company}</strong>
          </div>
        </div>

        <footer className="so-doc__foot">{data.footer}</footer>
      </article>
    </Card>
  );
}
