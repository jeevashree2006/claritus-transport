/**
 * Stage 7 - record the signed received copy (POD) and any damage or shortage.
 */
import { useState } from 'react';
import { FileCheck2, IndianRupee, MessageSquare } from 'lucide-react';
import { Alert, Button, Input } from '../../../../components/ui-kit';
import useStageSubmit from '../../hooks/useStageSubmit';
import { requirementsService } from '../../services/requirementsService';
import { formatMoney, parseAmount } from '../../utils/format';
import DeliveryDocuments from '../../../agent/DeliveryDocuments';
import { podInfo } from '../../../agent/useAgentDelivery';
import './StageForms.css';

export default function DeliveryForm({ requirement, onSaved }) {
  const rate = requirement.rateApproval.approvedRate;
  const [typed, setTyped] = useState({}); // what the admin typed; POD number / remarks otherwise come from the verified document
  const [agentView, setAgentView] = useState(null); // loaded by the document upload section
  const pod = podInfo(agentView);
  const [agentError, setAgentError] = useState(''); // the POD upload section couldn't load
  const [paperPod, setPaperPod] = useState(false); // POD checked outside the app (paper copy)
  // Without a verified upload (also when the upload section failed to load) the paper tickbox is required.
  const canVerify = pod.verified || paperPod;
  const values = {
    podNumber: typed.podNumber ?? pod.podNumber,
    damageAmount: typed.damageAmount ?? '',
    damageNote: typed.damageNote ?? pod.damageRemarks,
  };
  const { submitting, error, fieldErrors, setFieldErrors, submit } = useStageSubmit(onSaved);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setTyped((prev) => ({ ...prev, [name]: value }));
    if (fieldErrors[name]) setFieldErrors((prev) => ({ ...prev, [name]: undefined }));
  };

  const handleSubmit = (event) => {
    event.preventDefault();
    const damage = parseAmount(values.damageAmount) ?? 0;
    const errors = {};
    if (!values.podNumber.trim()) errors.podNumber = 'Enter the POD number';
    if (!Number.isFinite(damage)) errors.damageAmount = 'Enter the amount in numbers, e.g. 1500';
    else if (!(damage >= 0)) errors.damageAmount = 'Enter 0 or more';
    else if (damage >= rate) errors.damageAmount = `Must be less than the freight, ${formatMoney(rate)}`;
    if (damage > 0 && !values.damageNote.trim()) errors.damageNote = 'Describe the damage or shortage';
    if (Object.keys(errors).length) return setFieldErrors(errors);
    // A paper-checked POD is noted with the delivery so the history shows how it was verified.
    const paperNote = !pod.verified ? 'POD checked on paper (not uploaded)' : '';
    const damageNote = [damage > 0 ? values.damageNote.trim() : '', paperNote].filter(Boolean).join(' · ');
    return submit(() =>
      requirementsService.recordDelivery(requirement.requirementNo, {
        podNumber: values.podNumber.trim(),
        damageAmount: damage,
        damageNote: damageNote.slice(0, 250),
      })
    );
  };

  return (
    <form className="stage-form" onSubmit={handleSubmit} noValidate>
      <p className="stage-form__intro">
        Record the signed and stamped received copy and any damage or shortage. Damage is deducted from the payment.
      </p>
      {error && <Alert tone="danger">{error}</Alert>}
      <DeliveryDocuments
        requirementNo={requirement.requirementNo}
        onViewChange={setAgentView}
        onLoadError={setAgentError}
      />
      {agentError && !pod.verified && (
        <Alert tone="warning" title="POD upload isn’t available right now">
          You can still record the delivery from the paper POD: tick the box below once you’ve checked it.
        </Alert>
      )}
      {!agentError && pod.loaded && !pod.verified && !paperPod && (
        <Alert tone="warning" title="Upload and verify the POD first">
          {pod.uploaded
            ? 'Check the uploaded document above and mark it verified, or tick the box below if you checked a paper copy.'
            : 'Upload the signed received copy above, check it and mark it verified, or tick the box below if you checked a paper copy.'}
        </Alert>
      )}
      {!pod.verified && (
        <label className="stage-form__check">
          <input
            type="checkbox"
            checked={paperPod}
            onChange={(e) => setPaperPod(e.target.checked)}
            disabled={submitting}
          />
          I checked the signed POD outside the app (paper copy)
        </label>
      )}

      <Input
        label="POD number"
        name="podNumber"
        icon={FileCheck2}
        placeholder="POD-88412"
        maxLength={40}
        value={values.podNumber}
        onChange={handleChange}
        error={fieldErrors.podNumber}
        hint={!typed.podNumber && pod.podNumber ? 'Read from the uploaded document' : undefined}
        disabled={submitting}
      />
      <div className="stage-form__grid">
        <Input
          label="Damage or shortage (₹)"
          name="damageAmount"
          inputMode="decimal"
          icon={IndianRupee}

          placeholder="0 if none"
          value={values.damageAmount}
          onChange={handleChange}
          error={fieldErrors.damageAmount}
          disabled={submitting}
        />
        <Input
          label="Damage note"
          name="damageNote"
          icon={MessageSquare}
          placeholder="Needed if there’s damage"
          maxLength={250}
          value={values.damageNote}
          onChange={handleChange}
          error={fieldErrors.damageNote}
          disabled={submitting}
        />
      </div>

      <div className="stage-form__actions">
        <Button type="submit" icon={FileCheck2} loading={submitting} disabled={!canVerify}>
          Verify POD
        </Button>
      </div>
    </form>
  );
}
