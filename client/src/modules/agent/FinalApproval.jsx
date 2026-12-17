/**
 * Payment step: the final approval before paying the transporter. Shows the transporter's details
 * from the Transporters page (contact, address, approved bank account), the verified POD and the
 * settlement, lists anything that blocks the approval, and stores the admin's final approval
 * (a snapshot of what was approved) in the database. "Record payment" is enabled once approved.
 *
 *   <FinalApproval requirementNo="REQ-0004" onChange={setFinal} />   // onChange(finalApproval)
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { BadgeCheck, Building2, Eye, EyeOff, FileCheck2, Landmark, MessageSquare, ShieldCheck } from 'lucide-react';
import { Alert, Badge, Button, Input, Loader } from '../../components/ui-kit';
import { getErrorMessage } from '../../services/api';
import { formatDateTime, formatMoney } from '../requirements/utils/format';
import { maskAccount } from '../transporters/utils/format';
import { agentService } from './agentService';
import './AgentPanel.css';

const BANK_STATUS = {
  approved: { tone: 'success', text: 'Bank details approved' },
  pending: { tone: 'warning', text: 'Bank details waiting for approval' },
  rejected: { tone: 'danger', text: 'Bank details rejected' },
  none: { tone: 'danger', text: 'No bank details' },
};

export default function FinalApproval({ requirementNo, onChange, onLoadError }) {
  const [data, setDataState] = useState(null);
  // Tells the Payment form when this section can't load, so payment isn't blocked for good.
  const onLoadErrorRef = useRef(onLoadError);
  onLoadErrorRef.current = onLoadError;
  const [loadError, setLoadError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [revealAccount, setRevealAccount] = useState(false); // account number is masked until shown

  const setData = useCallback(
    (d) => {
      setDataState(d);
      onChange?.(d);
    },
    [onChange]
  );

  const load = useCallback(
    () =>
      agentService
        .getFinalApproval(requirementNo)
        .then((d) => {
          setData(d);
          setLoadError('');
          onLoadErrorRef.current?.('');
        })
        .catch((err) => {
          const message = getErrorMessage(err);
          setLoadError(message);
          onLoadErrorRef.current?.(message);
        }),
    [requirementNo, setData]
  );

  useEffect(() => {
    load();
  }, [load]);

  const approve = async () => {
    setBusy(true);
    setError('');
    try {
      setData(await agentService.giveFinalApproval(requirementNo, note.trim()));
      setNote('');
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (!data) {
    return (
      <section className="agent-docs-section" aria-label="Final approval">
        {loadError ? <Alert tone="danger">{loadError}</Alert> : <Loader showLabel label="Collecting the transporter’s details" />}
      </section>
    );
  }

  const { transporter: t, pod, settlement: s, problems, approval } = data;
  const bank = BANK_STATUS[t.bank.status] || BANK_STATUS.none;

  return (
    <section className="agent-docs-section final-approval" aria-labelledby={`final-${requirementNo}`}>
      <h3 className="agent-docs-section__title" id={`final-${requirementNo}`}>
        <BadgeCheck size={18} aria-hidden="true" /> Final approval
        {approval ? <Badge tone="success">Approved</Badge> : <Badge tone="warning">Waiting for the admin</Badge>}
      </h3>
      <p className="agent-panel__intro">
        Check the transporter’s details (from the Transporters page), the verified POD and the amount, then give the final
        approval. It is saved with these details, and the payment can then be recorded.
      </p>

      <div className="final-approval__grid">
        <div className="final-approval__box">
          <h4>
            <Building2 size={16} aria-hidden="true" /> Transporter
          </h4>
          <dl className="final-approval__list">
            <dt>Name</dt>
            <dd>
              {t.name} {!t.active && <Badge tone="danger">Inactive</Badge>}
            </dd>
            <dt>Contact</dt>
            <dd>
              {t.contactPerson || '–'}, {t.mobile || '–'}
              {t.whatsapp && t.whatsapp !== t.mobile ? ` (WhatsApp ${t.whatsapp})` : ''}
            </dd>
            <dt>Address</dt>
            <dd>{[t.address, t.city].filter(Boolean).join(', ') || '–'}</dd>
            {t.regularRoutes && (
              <>
                <dt>Regular routes</dt>
                <dd>{t.regularRoutes}</dd>
              </>
            )}
          </dl>
        </div>

        <div className="final-approval__box">
          <h4>
            <Landmark size={16} aria-hidden="true" /> Bank account <Badge tone={bank.tone}>{bank.text}</Badge>
          </h4>
          {t.bank.ready ? (
            <dl className="final-approval__list">
              <dt>Account holder</dt>
              <dd>{t.bank.accountHolder}</dd>
              <dt>Bank</dt>
              <dd>{t.bank.bankName || '–'}</dd>
              <dt>Account no.</dt>
              <dd>
                {/* Masked like on the Transporters page; the eye shows the full number. */}
                <span className="tr-mono">{revealAccount ? t.bank.accountNumber : maskAccount(t.bank.accountNumber)}</span>{' '}
                <Button
                  variant="ghost"
                  size="sm"
                  icon={revealAccount ? EyeOff : Eye}
                  onClick={() => setRevealAccount((r) => !r)}
                  aria-label={revealAccount ? 'Hide account number' : 'Show account number'}
                  title={revealAccount ? 'Hide account number' : 'Show account number'}
                />
              </dd>

              <dt>IFSC</dt>
              <dd>{t.bank.ifsc}</dd>
            </dl>
          ) : (
            <p className="agent-panel__hint">Add or approve the bank details on the Transporters page.</p>
          )}
        </div>

        <div className="final-approval__box">
          <h4>
            <FileCheck2 size={16} aria-hidden="true" /> POD
          </h4>
          <dl className="final-approval__list">
            <dt>POD number</dt>
            <dd>{pod.number || '–'}</dd>
            <dt>Document</dt>
            <dd>
              {pod.fileName ? (
                <>
                  {pod.fileName}
                  {pod.source === 'whatsapp' && ' (sent on WhatsApp)'}
                </>
              ) : pod.paper ? (
                'Paper copy, checked by hand (not uploaded)'
              ) : (
                '–'
              )}
            </dd>
            <dt>AI check</dt>
            <dd>{pod.aiVerdict === 'match' ? 'Matches the trip' : pod.aiVerdict === 'mismatch' ? 'Did not match' : pod.aiVerdict ? 'Needed a closer look' : '–'}</dd>
            <dt>Verified</dt>
            <dd>{pod.verifiedBy ? `${pod.verifiedBy}, ${formatDateTime(pod.verifiedAt)}` : '–'}</dd>
          </dl>
        </div>

        <div className="final-approval__box">
          <h4>
            <ShieldCheck size={16} aria-hidden="true" /> Amount
          </h4>
          <dl className="final-approval__list">
            <dt>Approved rate</dt>
            <dd>{formatMoney(s.approvedRate)}</dd>
            <dt>Damage deduction</dt>
            <dd>− {formatMoney(s.deduction)}</dd>
            <dt>
              <strong>Payable</strong>
            </dt>
            <dd>
              <strong>{formatMoney(s.payable)}</strong>
            </dd>
          </dl>
        </div>
      </div>

      {approval ? (
        <Alert tone="success" title="Final approval given">
          Approved by {approval.by} on {formatDateTime(approval.at)}: pay {formatMoney(approval.payable)} for POD {approval.podNumber}.
          {approval.note && ` ${approval.note}`} Record the payment below.
        </Alert>
      ) : (
        <>
          {problems.length > 0 && (
            <Alert tone="warning" title="Can’t approve yet">
              <ul className="final-approval__problems">
                {problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </Alert>
          )}
          {error && <Alert tone="danger">{error}</Alert>}
          <div className="agent-doc__decide">
            <Input
              label="Note (optional)"
              icon={MessageSquare}
              maxLength={300}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()} // inside the Payment form: Enter must not submit it
              disabled={busy}
            />
            <div className="agent-panel__actions">
              <Button icon={BadgeCheck} loading={busy} disabled={busy || problems.length > 0} onClick={approve}>
                Give final approval
              </Button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
