/**
 * Stage 3 - record the quote from each transporter who replied.
 */
import { useState } from 'react';
import { IndianRupee, Save } from 'lucide-react';
import { Alert, Button, Input } from '../../../../components/ui-kit';
import useStageSubmit from '../../hooks/useStageSubmit';
import { parseAmount, rateError } from '../../utils/format';
import { requirementsService } from '../../services/requirementsService';
import useAgentQuotes, { agentQuoteHint, agentQuoteValue } from '../../../agent/useAgentQuotes';
import OtherTransporters from './OtherTransporters';
import './StageForms.css';

export default function QuotationsForm({ requirement, onSaved }) {
  const asked = requirement.enquiry?.transporters || [];
  const [amounts, setAmounts] = useState({});
  const agentQuotes = useAgentQuotes(requirement.requirementNo); // quotes the AI agent read from WhatsApp
  const valueFor = (t) => amounts[t.id] ?? agentQuoteValue(agentQuotes[t.id]);
  const { submitting, error, setError, fieldErrors, setFieldErrors, submit } = useStageSubmit(onSaved);

  const handleChange = (id, value) => {
    setAmounts((prev) => ({ ...prev, [id]: value }));
    if (fieldErrors[`q_${id}`] || fieldErrors.quotes) setFieldErrors({});
    if (error) setError(''); // clear "Enter at least one quotation."
  };

  const handleSubmit = (event) => {
    event.preventDefault();
    const errors = {};
    const quotes = [];
    asked.forEach((t) => {
      const raw = valueFor(t);
      if (raw === undefined || raw === '') return;
      const msg = rateError(raw, '');
      if (msg) errors[`q_${t.id}`] = msg;
      else quotes.push({ transporterId: t.id, amount: parseAmount(raw) });
    });
    if (!quotes.length && !Object.keys(errors).length) {
      setError('Enter at least one quotation.');
      return undefined;
    }
    if (Object.keys(errors).length) return setFieldErrors(errors);
    return submit(() => requirementsService.recordQuotations(requirement.requirementNo, { quotes }));
  };

  return (
    <form className="stage-form" onSubmit={handleSubmit} noValidate>
      <div className="stage-form__top">
        <p className="stage-form__intro">
          Enter each quote for {requirement.vehicleType.name}, including all charges. Leave it blank if the transporter
          didn’t reply.
        </p>
        <OtherTransporters requirement={requirement} />
      </div>
      {error && <Alert tone="danger">{error}</Alert>}

      <div className="stage-form__grid">
        {asked.map((t) => (
          <Input
            key={t.id}
            label={t.name}
            inputMode="numeric"
            icon={IndianRupee}
            placeholder="Amount in ₹"
            value={valueFor(t)}
            onChange={(e) => handleChange(t.id, e.target.value)}
            error={fieldErrors[`q_${t.id}`]}
            hint={agentQuoteHint(agentQuotes[t.id], t.city)}
            disabled={submitting}
          />
        ))}
      </div>

      <div className="stage-form__actions">
        <Button type="submit" icon={Save} loading={submitting}>
          Save quotations
        </Button>
      </div>
    </form>
  );
}
