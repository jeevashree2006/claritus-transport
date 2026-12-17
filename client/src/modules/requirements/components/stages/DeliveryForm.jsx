/**
 * Stage 7 - record the signed received copy (POD) and any damage or shortage.
 * The POD is uploaded in the AI agent tab (DeliveryDocuments); this form shows the AI agent's verification
 * (success / rejected), asks the reason when rejecting, and keeps the paper-copy tickbox.
 */
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Bot, FileCheck2, IndianRupee, MessageSquare, XCircle } from 'lucide-react';
import { Alert, Button, Input } from '../../../../components/ui-kit';
import { getErrorMessage } from '../../../../services/api';
import useStageSubmit from '../../hooks/useStageSubmit';
import { requirementsService } from '../../services/requirementsService';
import { formatMoney, parseAmount } from '../../utils/format';
import { podInfo } from '../../../agent/useAgentDelivery';
import { agentService } from '../../../agent/agentService';
import useAgentView from '../../../agent/useAgentView';
import './StageForms.css';

export default function DeliveryForm({ requirement, onSaved }) {
  const rate = requirement.rateApproval.approvedRate;
  const ref = requirement.requirementNo;
  const [typed, setTyped] = useState({}); // what the admin typed; POD number / remarks otherwise come from the verified document
  // The POD is uploaded in the AI agent tab; this form shows the AI agent's verification and the decision.
  const agentView = useAgentView(ref, 5000);
  const pod = podInfo(agentView);
  const latest = agentView?.documents?.[0]; // newest document
  const pending = latest?.review.status === 'pending';
  const aiChecking = pending && (latest.ai.status === 'pending' || latest.ai.status === 'checking');
  const aiSuccess = pending && latest.ai.status === 'done' && latest.ai.verdict === 'match';
  const aiProblem = pending && !aiChecking && !aiSuccess; // mismatch, unclear, failed or no AI reader
  const [params, setParams] = useSearchParams();
  const openAgentTab = () => {
    const next = new URLSearchParams(params);
    next.set('tab', 'ai-agent');
    setParams(next, { replace: true });
  };
  const [paperPod, setPaperPod] = useState(false); // POD checked outside the app (paper copy)
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [rejectMsg, setRejectMsg] = useState('');
  // Verified POD, AI check passed (accepted on "Verify POD"), or a paper copy checked by the user.
  const canVerify = pod.verified || aiSuccess || paperPod;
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

  // Reject the uploaded POD with a reason: the AI agent tells the transporter on WhatsApp and asks for a new copy.
  const rejectPod = async () => {
    if (!reason.trim()) return setReasonError('Say why the POD is rejected (the transporter is told on WhatsApp)');
    setReasonError('');
    setRejecting(true);
    setRejectMsg('');
    try {
      await agentService.reviewDocument(ref, latest.id, 'rejected', reason.trim().slice(0, 300));
      setReason('');
      setRejectMsg('POD rejected. The AI agent asked the transporter for the correct copy.');
    } catch (err) {
      setReasonError(getErrorMessage(err));
    } finally {
      setRejecting(false);
    }
    return undefined;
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
    const acceptAi = !pod.verified && aiSuccess;
    // A paper-checked POD is noted with the delivery so the history shows how it was verified.
    const paperNote = !pod.verified && !acceptAi ? 'POD checked on paper (not uploaded)' : '';
    const damageNote = [damage > 0 ? values.damageNote.trim() : '', paperNote].filter(Boolean).join(' · ');
    return submit(async () => {
      // AI check passed: accept the document first, so the POD record shows it as verified.
      if (acceptAi) await agentService.reviewDocument(ref, latest.id, 'verified', 'AI agent verification passed');
      return requirementsService.recordDelivery(ref, {
        podNumber: values.podNumber.trim(),
        damageAmount: damage,
        damageNote: damageNote.slice(0, 250),
      });
    });
  };

  return (
    <form className="stage-form" onSubmit={handleSubmit} noValidate>
      <p className="stage-form__intro">
        Record the signed and stamped received copy and any damage or shortage. Damage is deducted from the payment.
      </p>
      {error && <Alert tone="danger">{error}</Alert>}
      {rejectMsg && <Alert tone="success">{rejectMsg}</Alert>}

      {pod.loaded && !latest && (
        <Alert tone="info" title="Waiting for the POD">
          The AI agent asks the transporter for the POD on WhatsApp. You can also upload it in the AI agent tab.
        </Alert>
      )}
      {pod.verified && (
        <Alert tone="success" title="AI agent verification: POD success">
          The POD was checked and verified. Check the POD number and any damage below, then press “Verify POD”.
        </Alert>
      )}
      {!pod.verified && latest?.review.status === 'rejected' && (
        <Alert tone="danger" title="POD rejected">
          {latest.review.note ? `Reason: ${latest.review.note}. ` : ''}The AI agent asked the transporter for the correct copy.
        </Alert>
      )}
      {aiChecking && (
        <Alert tone="info" title="AI agent is checking the POD">
          It compares the document with this trip (vehicle, driver, route, material, quantity, signature and stamp).
        </Alert>
      )}
      {aiSuccess && (
        <Alert tone="success" title="AI agent verification: POD success">
          {latest.ai.result?.summary || 'The document matches this trip.'} Press “Verify POD” to accept it.
        </Alert>
      )}
      {aiProblem && (
        <div className="stage-form__reject">
          <Alert tone="danger" title={latest.ai.verdict === 'unclear' ? 'POD needs a closer look' : 'POD rejected by the AI agent check'}>
            {latest.ai.status === 'done'
              ? latest.ai.result?.summary || 'The document does not match this trip.'
              : 'The AI agent could not check this document.'}{' '}
            Give the reason and reject it, so the transporter sends the correct copy.
          </Alert>
          <Input
            label="Reason for rejecting the POD"
            icon={MessageSquare}
            placeholder="Vehicle number on the POD is different"
            maxLength={300}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              setReasonError('');
            }}
            onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
            error={reasonError}
            disabled={rejecting || submitting}
          />
          <div className="stage-form__actions">
            <Button type="button" variant="secondary" icon={XCircle} loading={rejecting} disabled={submitting} onClick={rejectPod}>
              Reject POD
            </Button>
          </div>
        </div>
      )}

      <div>
        <Button type="button" variant="ghost" size="sm" icon={Bot} onClick={openAgentTab}>
          {latest ? 'See the POD in the AI agent tab' : 'Upload the POD in the AI agent tab'}
        </Button>
      </div>
      <label className="stage-form__check">
        <input type="checkbox" checked={paperPod} onChange={(e) => setPaperPod(e.target.checked)} disabled={submitting} />
        I checked the signed POD outside the app (paper copy)
      </label>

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
