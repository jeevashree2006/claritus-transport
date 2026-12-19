/**
 * Side box on Trip follow-up: the admin's tonnage check, the deductions and the advance.
 *   freight = per-tonne rate x actual tonnes (extra tonnes raise it)
 *   tarpaulin (0.2 t) is taken off the loaded tonnes, only the remaining tonnes are paid; minus loading charge (by vehicle type) = net payable
 *   advance = net payable - held balance (the held balance is paid with the final payment)
 * The server does the real calculation; the figures here are a preview while typing.
 */
import { useState } from 'react';
import { Banknote, Hash, IndianRupee, Scale } from 'lucide-react';
import { Alert, Badge, Button, Input } from '../../../../components/ui-kit';
import useStageSubmit from '../../hooks/useStageSubmit';
import { requirementsService } from '../../services/requirementsService';
import { formatMoney } from '../../utils/format';
import './StageForms.css';

const UTR_RE = /^[A-Z0-9]{10,22}$/;
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

export default function AdvanceBox({ requirement, onSaved }) {
  const s = requirement.settlement;
  const saved = requirement.tripCharges;
  const advance = requirement.payments.find((p) => p.type === 'advance');
  const planned = requirement.quantityTonnes;
  const [tonnes, setTonnes] = useState(String(saved?.actualTonnes ?? planned));
  const [utr, setUtr] = useState('');
  const charges = useStageSubmit(onSaved);
  const pay = useStageSubmit((r) => {
    setUtr('');
    onSaved(r);
  });
  if (!s) return null;

  const actual = Number(tonnes);
  const valid = Number.isFinite(actual) && actual > 0;
  const rules = s.rules;
  const perTonne = s.approvedRate / planned;
  const tarpaulinT = valid ? Math.min(rules.tarpaulinTonnes, actual) : 0;
  const payT = round2((valid ? actual : 0) - tarpaulinT);
  const payAmount = round2(perTonne * payT);
  const net = Math.max(round2(payAmount - rules.loadingCharge), 0);
  const held = Math.min(rules.heldBalance, net);
  const advanceDue = round2(net - held);
  const extra = valid ? round2(actual - planned) : 0;
  const unchanged = saved && valid && actual === saved.actualTonnes;

  const saveCharges = () => {
    if (!valid) return charges.setFieldErrors({ actualTonnes: 'Enter the tonnes loaded, e.g. 18.5' });
    return charges.submit(() => requirementsService.saveTripCharges(requirement.requirementNo, { actualTonnes: actual }));
  };

  const payAdvance = () => {
    const cleanUtr = utr.trim().toUpperCase();
    if (!UTR_RE.test(cleanUtr)) return pay.setFieldErrors({ utr: 'Enter the UTR: 10 to 22 letters and numbers' });
    return pay.submit(() =>
      requirementsService.recordAdvance(requirement.requirementNo, { amount: s.advanceAmount, utr: cleanUtr })
    );
  };

  return (
    <aside className="advance-box" aria-label="Advance and deductions">
      <h3 className="advance-box__title">Advance and deductions</h3>
      <p className="advance-box__hint">
        {requirement.vehicleType.name} · {formatMoney(round2(perTonne))} per tonne · booked {planned} t
      </p>
      {charges.error && <Alert tone="danger">{charges.error}</Alert>}

      <Input
        label="Tonnes actually loaded (admin check)"
        icon={Scale}
        inputMode="decimal"
        value={tonnes}
        onChange={(e) => {
          setTonnes(e.target.value);
          if (charges.fieldErrors.actualTonnes) charges.setFieldErrors({});
        }}
        error={charges.fieldErrors.actualTonnes}
        disabled={charges.submitting || Boolean(advance)}
      />

      <dl className="settlement advance-box__rows">
        <dt>Loaded</dt>
        <dd>{valid ? actual : '–'} t</dd>
        {extra !== 0 && (
          <>
            <dt className="advance-box__note">{extra > 0 ? 'Extra tonnes' : 'Short tonnes'}</dt>
            <dd className="advance-box__note">
              {extra > 0 ? '+' : '−'}
              {Math.abs(extra)} t
            </dd>
          </>
        )}
        <dt>Tarpaulin</dt>
        <dd>− {tarpaulinT} t</dd>
        <dt>Tonnes to pay</dt>
        <dd>{payT} t</dd>
        <dt>Amount for {payT} t</dt>
        <dd>{formatMoney(payAmount)}</dd>
        <dt>Loading charge</dt>
        <dd>− {formatMoney(rules.loadingCharge)}</dd>
        <dt className="settlement__total">Net payable</dt>
        <dd className="settlement__total">{formatMoney(net)}</dd>
        <dt>Held until delivery</dt>
        <dd>− {formatMoney(held)}</dd>
        <dt className="settlement__total">Advance now</dt>
        <dd className="settlement__total">{formatMoney(advanceDue)}</dd>
      </dl>

      {advance ? (
        <p className="advance-box__paid">
          <Badge tone="success">Advance paid</Badge> {formatMoney(advance.amount)} · UTR {advance.utr}
        </p>
      ) : (
        <>
          <Button size="sm" variant="secondary" loading={charges.submitting} disabled={unchanged} onClick={saveCharges}>
            {saved ? 'Update tonnage check' : 'Save tonnage check'}
          </Button>
          {saved && (
            <div className="advance-box__pay">
              {pay.error && <Alert tone="danger">{pay.error}</Alert>}
              <Input
                label={`UTR for the advance of ${formatMoney(s.advanceAmount)}`}
                icon={Hash}
                placeholder="HDFCN52026111234"
                maxLength={22}
                value={utr}
                onChange={(e) => {
                  setUtr(e.target.value);
                  if (pay.fieldErrors.utr) pay.setFieldErrors({});
                }}
                error={pay.fieldErrors.utr}
                disabled={pay.submitting}
              />
              <Button size="sm" icon={Banknote} loading={pay.submitting} disabled={!unchanged} onClick={payAdvance}>
                Record advance
              </Button>
            </div>
          )}
        </>
      )}
      <p className="advance-box__hint">
        Final payment after delivery: {formatMoney(advance ? s.balance : held)}
        {saved || advance ? '' : ' (save the tonnage check to lock this in)'}.
      </p>
    </aside>
  );
}
