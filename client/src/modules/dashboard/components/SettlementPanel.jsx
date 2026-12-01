/**
 * Money for the period: outstanding headline, paid share bar and the breakdown.
 * settlement = { trips, approved, damage, payable, paid, outstanding, due } from GET /api/dashboard.
 */
import { formatMoney, share } from '../utils/format';
import './SettlementPanel.css';

export default function SettlementPanel({ settlement }) {
  const { trips, approved, damage, payable, paid, outstanding, due } = settlement;
  const paidPct = share(paid, payable);

  return (
    <div className="dash-settlement">
      <div className="dash-settlement__headline">
        <p className="dash-settlement__eyebrow">Outstanding</p>
        <p className="dash-settlement__amount">{formatMoney(outstanding)}</p>
        <p className="dash-settlement__sub">
          {due > 0 ? (
            <>
              <strong>{formatMoney(due)}</strong> due now – POD verified
            </>
          ) : (
            'Nothing due right now'
          )}
        </p>
      </div>

      <div className="dash-settlement__progress">
        <div className="dash-settlement__progress-head">
          <span>Paid of net payable</span>
          <span className="dash-settlement__progress-pct">{paidPct}%</span>
        </div>
        <span
          className="dash-settlement__bar"
          role="meter"
          aria-label="Share of net payable already paid"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={paidPct}
        >
          <span className="dash-settlement__bar-fill" style={{ width: `${Math.min(paidPct, 100)}%` }} />
        </span>
      </div>

      <dl className="dash-settlement__grid">
        <div className="dash-settlement__item">
          <dt>Approved value</dt>
          <dd>{formatMoney(approved)}</dd>
        </div>
        <div className="dash-settlement__item dash-settlement__item--danger">
          <dt>Damage deductions</dt>
          <dd>{damage > 0 ? `− ${formatMoney(damage)}` : formatMoney(0)}</dd>
        </div>
        <div className="dash-settlement__item">
          <dt>Net payable</dt>
          <dd>{formatMoney(payable)}</dd>
        </div>
        <div className="dash-settlement__item dash-settlement__item--success">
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
