/**
 * "Transporter check" card on the Quotations and Rate approval steps: every quoting transporter
 * cross-checked against their own past trips with us, lowest quote first and open by default.
 * Facts only - it never ranks or rejects anyone; the admin decides (FRD FR-TR-009).
 */
import { useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, Info, ShieldCheck, Sparkles } from 'lucide-react';
import { Badge, Card, Loader } from '../../components/ui-kit';
import { formatMoney } from '../requirements/utils/format';
import './TransporterCheck.css';

const STATUS_TONE = { proven: 'success', check: 'warning', new: 'info' };
const FACT_ICON = { ok: CheckCircle2, warn: AlertTriangle, info: Info };

export default function TransporterCheck({ vetting }) {
  const [open, setOpen] = useState(() => new Set());

  if (!vetting) {
    return (
      <Card title="Transporter check" icon={ShieldCheck}>
        <Loader showLabel label="Checking the transporters’ past trips…" />
      </Card>
    );
  }
  if (!vetting.candidates.length) return null; // no quotes yet

  const lowestId = vetting.lowestTransporterId;
  // Lowest clear quote open by default (or the first one when every amount is unclear).
  const firstId = lowestId ?? vetting.candidates[0].transporterId;
  const isOpen = (id) => (open.has(id) ? id !== firstId : id === firstId);
  const toggle = (id) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <Card title="Transporter check" icon={ShieldCheck} className="tcheck">
      <div className="tcheck__body">
        <p className="tcheck__intro">
          Each quoting transporter checked against their own trips with us in the last {vetting.thresholds.historyMonths} months.
          Facts only: nothing is approved or rejected automatically.
        </p>

        {vetting.comparison && <p className="tcheck__compare">{vetting.comparison}</p>}

        {vetting.summary?.text && (
          <div className="tcheck__ai">
            <Sparkles size={16} aria-hidden="true" />
            <p>{vetting.summary.text}</p>
          </div>
        )}
        {vetting.summary?.pending && <p className="tcheck__hint">The AI agent is writing a short summary…</p>}

        <ol className="tcheck__list">
          {vetting.candidates.map((c) => {
            const expanded = isOpen(c.transporterId);
            const warns = c.facts.filter((f) => f.status === 'warn');
            return (
              <li key={c.transporterId} className={`tcheck__item tcheck__item--${c.status}`}>
                <button
                  type="button"
                  className="tcheck__head"
                  aria-expanded={expanded}
                  onClick={() => toggle(c.transporterId)}
                >
                  <span className="tcheck__rank">{c.rank}</span>
                  <span className="tcheck__who">
                    <span className="tcheck__name">
                      {c.name}
                      {c.transporterId === lowestId && <Badge tone="success">Lowest</Badge>}
                    </span>
                    <span className="tcheck__meta">
                      {c.unclear ? `"${c.amount}" (amount unclear)` : formatMoney(c.amount)} · {c.trips ? `${c.trips} trip${c.trips === 1 ? '' : 's'} with us` : 'no trips with us yet'}
                      {warns.length > 0 && ` · ${warns.length} warning${warns.length === 1 ? '' : 's'}`}
                    </span>
                  </span>
                  <Badge tone={STATUS_TONE[c.status]}>{c.statusLabel}</Badge>
                  <ChevronDown size={18} className="tcheck__chev" aria-hidden="true" />
                </button>

                {expanded && (
                  <ul className="tcheck__facts">
                    {c.facts.map((f) => {
                      const Icon = FACT_ICON[f.status];
                      return (
                        <li key={f.key} className={`tcheck__fact tcheck__fact--${f.status}`}>
                          <Icon size={16} aria-hidden="true" className="tcheck__fact-icon" />
                          <span>
                            <strong>{f.title}</strong> {f.text}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            );
          })}
        </ol>

        <p className="tcheck__hint">
          Approving a transporter marked <strong>Check first</strong> needs a short reason; it is saved with the approval.
          Thresholds are in Settings › Transporter check.
        </p>
      </div>
    </Card>
  );
}
