/**
 * Settlement summary: freight - tarpaulin - loading charge - damage = net payable; advance, paid and balance.
 */
import { formatMoney } from '../../utils/format';
import './StageForms.css';

export default function Settlement({ requirement }) {
  const s = requirement.settlement;
  if (!s) return null;
  const closed = requirement.payments.some((p) => p.type === 'final');

  return (
    <dl className="settlement">
      <dt>Approved rate</dt>
      <dd>{formatMoney(s.approvedRate)}</dd>
      {s.checked && (
        <>
          <dt>
            Tonnage checked: {s.actualTonnes} t (booked {s.plannedTonnes} t)
          </dt>
          <dd>
            {s.extraAmount >= 0 ? '+' : '−'} {formatMoney(Math.abs(s.extraAmount))}
          </dd>
          <dt>Tarpaulin ({s.tarpaulinTonnes} t, pay on {s.payableTonnes} t)</dt>
          <dd>− {formatMoney(s.tarpaulinAmount)}</dd>
          <dt>Loading charge</dt>
          <dd>− {formatMoney(s.loadingCharge)}</dd>
        </>
      )}
      <dt>Damage deduction</dt>
      <dd>− {formatMoney(s.damage)}</dd>
      <dt className="settlement__total">Payable to {requirement.rateApproval.transporterName}</dt>
      <dd className="settlement__total">{formatMoney(s.payable)}</dd>
      {s.advancePaid > 0 && (
        <>
          <dt>Advance paid</dt>
          <dd>− {formatMoney(s.advancePaid)}</dd>
          <dt className="settlement__total">Final payment</dt>
          <dd className="settlement__total">{formatMoney(s.balance)}</dd>
        </>
      )}
      {closed && (
        <>
          <dt>Paid</dt>
          <dd>{formatMoney(s.paid)}</dd>
          <dt>Balance</dt>
          <dd>{formatMoney(s.balance)}</dd>
        </>
      )}
    </dl>
  );
}
