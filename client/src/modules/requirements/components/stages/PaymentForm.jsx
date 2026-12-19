/**
 * Stage 8 - pay the transporter and close the trip.
 * Net payable = freight (actual tonnes) - tarpaulin - loading charge - damage, calculated by the server
 * (software logic, not AI). The final payment is what is left after the advance.
 */
import { useState } from 'react';
import { Banknote, Hash, IndianRupee } from 'lucide-react';
import { Alert, Button, Input } from '../../../../components/ui-kit';
import useStageSubmit from '../../hooks/useStageSubmit';
import { requirementsService } from '../../services/requirementsService';
import { formatMoney, parseAmount } from '../../utils/format';
import Settlement from './Settlement';
import FinalApproval from '../../../agent/FinalApproval';
import './StageForms.css';

const UTR_RE = /^[A-Z0-9]{10,22}$/;

export default function PaymentForm({ requirement, onSaved }) {
  const { settlement } = requirement;
  const [amount, setAmount] = useState(String(settlement.balance));
  const [utr, setUtr] = useState('');
  const [final, setFinal] = useState(null); // final approval (transporter details + POD), given before paying
  const [finalError, setFinalError] = useState(''); // the final approval section couldn't load
  // Paying needs the final approval (the server checks it too).
  const canPay = Boolean(final?.approval);
  const { submitting, error, fieldErrors, setFieldErrors, submit } = useStageSubmit(onSaved);

  const handleSubmit = (event) => {
    event.preventDefault();
    const cleanUtr = utr.trim().toUpperCase();
    const errors = {};
    const paid = parseAmount(amount);
    if (paid === null) errors.amount = 'Enter the amount paid';
    else if (!Number.isFinite(paid)) errors.amount = 'Enter the amount in numbers, e.g. 1500';
    else if (paid !== settlement.balance) errors.amount = `Must equal the amount left to pay, ${formatMoney(settlement.balance)}`;
    if (!UTR_RE.test(cleanUtr)) errors.utr = 'Enter the UTR: 10 to 22 letters and numbers';
    if (Object.keys(errors).length) return setFieldErrors(errors);
    return submit(() => requirementsService.recordPayment(requirement.requirementNo, { amount: paid, utr: cleanUtr }));
  };

  return (
    <form className="stage-form" onSubmit={handleSubmit} noValidate>
      <Settlement requirement={requirement} />
      <FinalApproval requirementNo={requirement.requirementNo} onChange={setFinal} onLoadError={setFinalError} />
      {finalError && !final?.approval && (
        <Alert tone="warning" title="Final approval isn’t available right now">
          Payment needs the final approval. Reload the page to try again.
        </Alert>
      )}
      {error && <Alert tone="danger">{error}</Alert>}

      <div className="stage-form__grid">
        <Input
          label="Amount paid (₹)"
          inputMode="decimal"
          icon={IndianRupee}
          value={amount}

          onChange={(e) => {
            setAmount(e.target.value);
            if (fieldErrors.amount) setFieldErrors((p) => ({ ...p, amount: undefined }));
          }}
          error={fieldErrors.amount}
          disabled={submitting}
        />
        <Input
          label="UTR (bank reference)"
          icon={Hash}
          placeholder="HDFCN52026111234"
          autoCapitalize="characters"
          maxLength={22}
          value={utr}
          onChange={(e) => {
            setUtr(e.target.value);
            if (fieldErrors.utr) setFieldErrors((p) => ({ ...p, utr: undefined }));
          }}
          error={fieldErrors.utr}
          disabled={submitting}
        />
      </div>

      <div className="stage-form__actions">
        <Button type="submit" icon={Banknote} loading={submitting} disabled={!canPay}>
          Record payment and close trip
        </Button>
      </div>
    </form>
  );
}
