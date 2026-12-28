/**
 * Stage 4 - compare the quotes and approve the final rate.
 * The lowest quote is highlighted but never selected automatically (BRD rule 1, FR-TR-036).
 */
import { useState } from 'react';
import { CheckCircle2, IndianRupee, MessageSquare } from 'lucide-react';
import { Alert, Badge, Button, Input, Table } from '../../../../components/ui-kit';
import useAgentView from '../../../agent/useAgentView';
import useVetting, { needsReason, vettingFor } from '../../../agent/useVetting';
import useStageSubmit from '../../hooks/useStageSubmit';
import { requirementsService } from '../../services/requirementsService';
import { formatDay, formatMoney, parseAmount, rateError } from '../../utils/format';
import './StageForms.css';

export default function RateApprovalForm({ requirement, onSaved }) {
  const quotes = requirement.quotations; // sorted lowest first by the API
  const lowest = quotes[0]?.amount;
  const last = requirement.lastApprovedRate;
  const [pick, setPick] = useState(null);
  const [rate, setRate] = useState('');
  const [note, setNote] = useState('');
  const { submitting, error, fieldErrors, setFieldErrors, submit } = useStageSubmit(onSaved);
  const vetting = useVetting(requirement.requirementNo); // transporter check (AI agent)
  const chats = useAgentView(requirement.requirementNo, 15000)?.quotes || []; // truck and driver sent on WhatsApp with the rate
  const flagged = pick != null && needsReason(vetting, pick);

  const choose = (quote) => {
    // Clicking the row that's already chosen keeps the negotiated rate the user typed.
    if (quote.transporterId === pick) return;
    setPick(quote.transporterId);
    setRate(String(quote.amount)); // start from the quoted amount; edit after negotiation
    setFieldErrors({});
  };

  const handleSubmit = (event) => {
    event.preventDefault();
    const errors = {};
    if (!pick) errors.transporterId = 'Choose a transporter';
    const rateMsg = rateError(rate, 'Enter the final rate');
    if (rateMsg) errors.approvedRate = rateMsg;
    if (flagged && !note.trim()) errors.note = 'Transporter check flagged this transporter. Give a reason for approving.';
    if (Object.keys(errors).length) return setFieldErrors(errors);
    return submit(() =>
      requirementsService.approveRate(requirement.requirementNo, {
        transporterId: pick,
        approvedRate: parseAmount(rate),
        note: (flagged ? `Approved despite transporter check: ${note.trim()}` : note.trim()).slice(0, 250),
      })
    );
  };

  const columns = [
    {
      key: 'pick',
      header: <span className="sr-only">Choose</span>,
      mobile: 'badge',
      render: (q) => (
        <input
          type="radio"
          name="rate-pick"
          className="quote-table__radio"
          checked={pick === q.transporterId}
          onChange={() => choose(q)}
          aria-label={`Choose ${q.transporterName}`}
          disabled={submitting}
        />
      ),
    },
    {
      key: 'transporterName',
      header: 'Transporter',
      mobile: 'title',
      render: (q) => (
        <>
          {q.transporterName} {q.amount === lowest && <Badge tone="success">Lowest</Badge>}{' '}
          {vettingFor(vetting, q.transporterId) && (
            <Badge tone={{ proven: 'success', check: 'warning', new: 'info' }[vettingFor(vetting, q.transporterId).status]}>
              {vettingFor(vetting, q.transporterId).statusLabel}
            </Badge>
          )}
        </>
      ),
    },
    {
      key: 'truck',
      header: 'Truck and driver',
      render: (q) => {
        const sent = chats.find((c) => c.transporterId === q.transporterId);
        return [sent?.vehicleNo, sent?.vehicleType, sent?.driverMobile].filter(Boolean).join(' · ') || 'Not sent yet';
      },
    },
    { key: 'amount', header: 'Quote', align: 'right', mobile: 'meta', render: (q) => formatMoney(q.amount) },
    {
      key: 'diff',
      header: 'vs lowest',
      align: 'right',
      render: (q) => (q.amount === lowest ? '–' : `+${formatMoney(q.amount - lowest)}`),
    },
  ];
  if (last) {
    columns.push({
      key: 'vsLast',
      header: 'vs last rate',
      align: 'right',
      render: (q) => {
        const d = q.amount - last.rate;
        if (d === 0) return '±0';
        return (
          <span className={d > 0 ? 'quote-table__diff--up' : 'quote-table__diff--down'}>
            {d > 0 ? '+' : '−'}
            {formatMoney(Math.abs(d))}
          </span>
        );
      },
    });
  }

  return (
    <form className="stage-form" onSubmit={handleSubmit} noValidate>
      <p className="stage-form__intro">
        All quotes are for {requirement.vehicleType.name}. Choose the transporter yourself; the lowest quote isn’t picked
        automatically.
      </p>
      {last && (
        <Alert tone="info">
          Last approved rate on this route: <strong>{formatMoney(last.rate)}</strong> ({last.transporterName},{' '}
          {last.requirementNo}, {formatDay(last.at)})
        </Alert>
      )}
      {error && <Alert tone="danger">{error}</Alert>}

      <Table
        className="quote-table"
        columns={columns}
        data={quotes}
        rowKey="transporterId"
        caption="Quotations"
        mobileCards
        onRowClick={submitting ? undefined : choose}
      />
      {fieldErrors.transporterId && <p className="stage-form__error">{fieldErrors.transporterId}</p>}

      <div className="stage-form__grid">
        <Input
          label="Final rate after negotiation (₹)"
          inputMode="decimal"
          icon={IndianRupee}
          value={rate}

          onChange={(e) => {
            setRate(e.target.value);
            if (fieldErrors.approvedRate) setFieldErrors({});
          }}
          error={fieldErrors.approvedRate}
          disabled={submitting}
        />
        <Input
          label={flagged ? 'Reason for approving (required)' : 'Note'}
          icon={MessageSquare}
          placeholder={flagged ? 'Spoke to them, vehicle confirmed for the date' : 'Negotiated from ₹31,000'}
          maxLength={250}
          value={note}
          onChange={(e) => {
            setNote(e.target.value);
            if (fieldErrors.note) setFieldErrors((prev) => ({ ...prev, note: undefined }));
          }}
          error={fieldErrors.note}
          disabled={submitting}
        />
      </div>

      <div className="stage-form__actions">
        <Button type="submit" icon={CheckCircle2} loading={submitting}>
          Approve rate
        </Button>
      </div>
    </form>
  );
}
