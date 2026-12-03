/**
 * Money for the period, in the Zoho Books "Total Payables" style:
 * outstanding total, a paid-share bar, then the breakdown as labelled columns.
 * settlement = { trips, approved, damage, payable, paid, outstanding, due } from GET /api/dashboard.
 */
import { formatMoney, share } from '../utils/format';
import './SettlementPanel.css';

export default function SettlementPanel({ settlement }) {
  const { trips, approved, damage, payable, paid, outstanding, due } = settlement;
  const paidPct = share(paid, payable);

  return (
    <div className="dash-settlement">
      <p className="dash-settlement__line">
        Total outstanding <strong className="dash-settlement__amount">{formatMoney(outstanding)}</strong>
      </p>

      <span
        className="dash-settlement__bar"
        role="meter"
        aria-label="Share of net payable already paid"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={paidPct}
        title={`${paidPct}% of net payable paid`}
      >
        <span className="dash-settlement__bar-fill" style={{ width: `${Math.min(paidPct, 100)}%` }} />
      </span>
      <p className="dash-settlement__sub">
        {paidPct}% paid ·{' '}
        {due > 0 ? (
          <>
            <strong>{formatMoney(due)}</strong> due now (POD verified)
          </>
        ) : (
          'nothing due right now'
        )}
      </p>

      <dl className="dash-settlement__columns">
        <div className="dash-settlement__col dash-settlement__col--info">
          <dt>Approved</dt>
          <dd>{formatMoney(approved)}</dd>
        </div>
        <div className="dash-settlement__col dash-settlement__col--danger">
          <dt>Deductions</dt>
          <dd>{damage > 0 ? `− ${formatMoney(damage)}` : formatMoney(0)}</dd>
        </div>
        <div className="dash-settlement__col">
          <dt>Net payable</dt>
          <dd>{formatMoney(payable)}</dd>
        </div>
        <div className="dash-settlement__col dash-settlement__col--success">
          <dt>Paid</dt>
          <dd>{formatMoney(paid)}</dd>
        </div>
      </dl>

      <p className="dash-settlement__foot">
        Across {trips} {trips === 1 ? 'trip' : 'trips'} with an approved rate
      </p>
    </div>
  );
}
