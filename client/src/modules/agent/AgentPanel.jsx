/**
 * AI agent card on the requirement screen (Enquiry, Quotations, Rate approval and Booking steps).
 *  - Enquiry:      the agent picks transporters from past trips and sends the WhatsApp enquiry
 *  - Quotations:   replies read by the agent, ranked lowest quote first; "No reply arrived" + reminders;
 *                  the admin approves one manually
 *  - Booking:      vehicle and driver details the approved transporter sent on WhatsApp; booked automatically once complete
 *  - Delivery:     not here - the POD upload section (DeliveryDocuments) sits inside the Step 7 form, above "POD number"
 * Trip follow-up and later steps are unchanged (the card is hidden there).
 *
 * Usage (RequirementDetail): <AgentPanel requirement={r} onSaved={handleSaved} onChanged={setRequirement} />
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell,
  Bot,
  CheckCircle2,
  Clock,
  IndianRupee,
  MessageSquare,
  Phone,
  Send,
  Truck,
  User,
} from 'lucide-react';
import { Alert, Badge, Button, Card, Input, Loader, Select } from '../../components/ui-kit';
import { getErrorMessage } from '../../services/api';
import { getFieldErrors, requirementsService } from '../requirements/services/requirementsService';
import {
  formatDateTime,
  formatMoney,
  normalizeMobile,
  parseAmount,
  rateError as rateLimitError,
} from '../requirements/utils/format';
import { agentService } from './agentService';
import TransporterCheck from './TransporterCheck';
import useVetting, { needsReason, vettingFor } from './useVetting';
import './AgentPanel.css';

const VETTING_TONE = { proven: 'success', check: 'warning', new: 'info' };

const STAGE = { ENQUIRY: 2, QUOTATIONS: 3, RATE_APPROVAL: 4, BOOKING: 5 };

const STATE_BADGE = {
  quoted: { tone: 'success', text: 'Quoted' },
  check: { tone: 'warning', text: 'Check amount' },
  replied: { tone: 'info', text: 'Replied, no rate' },
  declined: { tone: 'neutral', text: 'Declined' },
  no_reply: { tone: 'warning', text: 'No reply arrived' },
};

const VEHICLE_NO_RE = /^[A-Z]{2}\s?\d{1,2}\s?[A-Z]{0,3}\s?\d{1,4}$/;

function minutesLabel(min) {
  if (min % 60 === 0) return `${min / 60} hour${min === 60 ? '' : 's'}`;
  return `${min} minutes`;
}

export default function AgentPanel({ requirement, onSaved, onChanged }) {
  const ref = requirement.requirementNo;
  const stage = requirement.currentStage;
  const visible = requirement.status === 'open' && stage >= STAGE.ENQUIRY && stage <= STAGE.BOOKING;

  const [view, setView] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  // Transporter check on the quotes (Quotations and Rate approval steps).
  const vetting = useVetting(ref, {
    enabled: requirement.status === 'open' && (stage === STAGE.QUOTATIONS || stage === STAGE.RATE_APPROVAL),
  });

  // Fetch the agent's view; if the agent moved the requirement on (e.g. sent the enquiry),
  // refresh the requirement too so the step card matches.
  const stageRef = useRef(stage);
  stageRef.current = stage;
  // Only the newest call may update the screen: a slow, older reply (or one that lands after
  // the panel closed or another requirement opened) is dropped.
  const seq = useRef(0);
  useEffect(() => () => {
    seq.current += 1;
  }, [ref]);
  const refresh = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const data = await agentService.get(ref);
      if (mine !== seq.current) return;
      setView(data);
      setLoadError('');
      if (data.stage !== stageRef.current) {
        const fresh = await requirementsService.get(ref);
        if (mine === seq.current) onChanged?.(fresh);
      }
    } catch (err) {
      if (mine === seq.current) setLoadError(getErrorMessage(err));
    }
  }, [ref, onChanged]);

  useEffect(() => {
    if (!visible) return undefined;
    refresh();
    const every = stage === STAGE.RATE_APPROVAL ? 15000 : 5000;
    const timer = setInterval(() => !document.hidden && refresh(), every);
    return () => clearInterval(timer);
  }, [visible, stage, refresh]);

  if (!visible) return null;

  const run = async (key, fn, doneMessage) => {
    setBusy(key);
    setError('');
    setNotice('');
    try {
      await fn();
      if (doneMessage) setNotice(doneMessage);
    } catch (err) {
      const fields = Object.values(getFieldErrors(err));
      setError(fields.length ? fields.join('. ') : getErrorMessage(err));
    } finally {
      setBusy('');
    }
  };

  // The enquiry was recorded but the agent failed before any WhatsApp went out: offer "send" again.
  const stuckAfterFailedStart =
    stage === STAGE.QUOTATIONS && view?.run?.status === 'failed' && (view?.quotes?.length ?? 0) === 0;

  const action = view && (
    <span className="agent-panel__modes">
      <Badge tone={view.testMode ? 'warning' : 'success'}>{view.testMode ? 'WhatsApp: test mode' : 'WhatsApp: live'}</Badge>
      <Badge tone="neutral">
        {view.readsWith === 'rules' || !view.readsWithLabel ? 'Replies read by rules' : `Replies read by ${view.readsWithLabel}`}
      </Badge>
    </span>
  );

  const showCheck = stage === STAGE.QUOTATIONS || stage === STAGE.RATE_APPROVAL;

  return (
    <>
    <Card title="AI agent" icon={Bot} action={action} className="agent-panel">
      {!view && !loadError && <Loader showLabel label="Loading the AI agent" />}
      {loadError && !view && <Alert tone="danger">{loadError}</Alert>}
      {view && (
        <div className="agent-panel__body">
          {view.testMode && (
            <p className="agent-panel__hint">
              Test mode: messages are saved and shown here but not sent on WhatsApp. Use “Simulate a reply” to try the
              flow. Add the WhatsApp keys to server/.env to go live.
            </p>
          )}
          {error && <Alert tone="danger">{error}</Alert>}
          {notice && <Alert tone="success">{notice}</Alert>}

          {(stage === STAGE.ENQUIRY || stuckAfterFailedStart) && (
            <EnquiryStep view={view} busy={busy} onStart={() => run('start', async () => setView(await agentService.start(ref)))} />
          )}

          {(stage === STAGE.QUOTATIONS || stage === STAGE.RATE_APPROVAL) && !stuckAfterFailedStart && (
            <QuotesStep
              requirement={requirement}
              view={view}
              vetting={vetting}
              busy={busy}
              onRemind={() => run('remind', async () => setView(await agentService.remind(ref)), 'Reminder sent.')}
              onApprove={(q, rate, note) =>
                run('approve', async () => {
                  let recorded = false;
                  if (stage === STAGE.QUOTATIONS) {
                    // Unclear amounts ("56") are not real quotes; the one being approved is recorded at the rate typed.
                    const quotes = view.quotes
                      .filter((x) => x.state === 'quoted' && x.transporterId !== q.transporterId)
                      .map((x) => ({ transporterId: x.transporterId, amount: x.amount }));
                    quotes.push({ transporterId: q.transporterId, amount: q.state === 'quoted' ? q.amount : rate });
                    await requirementsService.recordQuotations(ref, { quotes });
                    recorded = true;
                  }
                  try {
                    onSaved(await requirementsService.approveRate(ref, { transporterId: q.transporterId, approvedRate: rate, note }));
                  } catch (err) {
                    // Quotations were saved but approving failed: reload so the screen shows Rate approval.
                    if (recorded) requirementsService.get(ref).then((fresh) => onChanged?.(fresh)).catch(() => {});
                    throw err;
                  }
                })
              }
            />
          )}

          {stage === STAGE.BOOKING && (
            <BookingStep
              requirement={requirement}
              view={view}
              busy={busy}
              onRemind={() => run('remind', async () => setView(await agentService.remind(ref)), 'Reminder sent.')}
              onBook={(values) => run('book', async () => onSaved(await requirementsService.bookVehicle(ref, values)))}
            />
          )}

          {view.testMode && (stage === STAGE.QUOTATIONS || stage === STAGE.BOOKING) && (
            <SimulateReply
              view={view}
              stage={stage}
              busy={busy}
              onSend={(transporterId, text) =>
                run('simulate', async () => setView(await agentService.simulateReply(ref, transporterId, text)))
              }
            />
          )}

          {view.log.length > 0 && <MessageLog log={view.log} />}
        </div>
      )}
    </Card>
    {showCheck && <TransporterCheck vetting={vetting} />}
    </>
  );
}

/* ------------------------------------------------------------------ Enquiry */

function EnquiryStep({ view, busy, onStart }) {
  const r = view.run;
  if (!r) return <Loader showLabel label="The AI agent is choosing transporters from past trips…" />;
  const tone = r.status === 'failed' ? 'danger' : 'warning';
  const title =
    r.status === 'no_transporter'
      ? 'No transporter to ask'
      : r.status === 'failed'
        ? 'The AI agent could not send the enquiry'
        : 'The AI agent has not sent this enquiry';
  return (
    <div className="agent-panel__section">
      <Alert tone={tone} title={title}>
        {r.note}
      </Alert>
      <div className="agent-panel__actions">
        <Button icon={Send} loading={busy === 'start'} disabled={Boolean(busy)} onClick={onStart}>
          Send enquiry with the AI agent
        </Button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ Quotations */

function QuotesStep({ requirement, view, vetting, busy, onRemind, onApprove }) {
  const [approving, setApproving] = useState(null); // transporterId
  const [rate, setRate] = useState('');
  const [note, setNote] = useState('');
  const [rateError, setRateError] = useState('');
  const [noteError, setNoteError] = useState('');
  const quoted = view.quotes.filter((q) => q.state === 'quoted').length;
  const unclear = view.quotes.filter((q) => q.state === 'check').length;
  const atQuotations = requirement.currentStage === STAGE.QUOTATIONS;
  // At Rate approval only saved quotes can be approved (the Requirements module checks this too).
  const canApprove = (q) => (q.state === 'quoted' || q.state === 'check') && (atQuotations || q.saved);
  const canRemind = requirement.currentStage === STAGE.QUOTATIONS && view.waitingCount > 0;

  const open = (q) => {
    setApproving(q.transporterId);
    setRate(q.state === 'check' ? '' : String(q.amount)); // unclear amount: the admin types the confirmed rate
    setNote('');
    setRateError('');
    setNoteError('');
  };
  const confirm = (q) => {
    // Same ₹1,000 to ₹1 crore limits as the Rate approval step.
    const limitMsg = rateLimitError(rate, 'Enter the final rate');
    if (limitMsg) return setRateError(limitMsg);
    const value = parseAmount(rate);
    if (q.state === 'check' && value < view.minQuoteAmount) {
      return setRateError(`Enter the full rate in rupees (at least ${formatMoney(view.minQuoteAmount)})`);
    }
    // Transporter check flagged something: the admin must say why they approve anyway.
    const flagged = needsReason(vetting, q.transporterId);
    if (flagged && !note.trim()) return setNoteError('Transporter check flagged this transporter. Give a reason for approving.');
    const auto =
      q.state === 'check'
        ? `Transporter wrote "${q.amount}" on WhatsApp; rate confirmed as ${formatMoney(value)}`
        : value !== q.amount
          ? `Negotiated from ${formatMoney(q.amount)}`
          : '';
    const text = flagged ? `Approved despite transporter check: ${note.trim()}` : note.trim() || auto;
    return onApprove(q, value, text.slice(0, 250));
  };

  if (!view.quotes.length) {
    return <p className="agent-panel__hint">The AI agent didn’t send this enquiry, so there are no WhatsApp replies here.</p>;
  }

  return (
    <div className="agent-panel__section">
      <p className="agent-panel__intro">
        {view.run?.note && <>Asked {view.quotes.length} transporters: {view.run.note}. </>}
        {quoted
          ? `${quoted} quote${quoted > 1 ? 's' : ''} so far, lowest first. Approve one yourself; nothing is approved automatically.`
          : unclear
            ? 'No clear quote yet. Replies appear here as they arrive.'
            : 'Waiting for quotes. Replies appear here as they arrive.'}
        {unclear > 0 && ` ${unclear} repl${unclear > 1 ? 'ies have' : 'y has'} an unclear amount to check.`}
      </p>
      {atQuotations && view.autoSave && (
        <p className="agent-panel__autosave">
          {new Date(view.autoSave.at) > new Date()
            ? `Quotations are saved automatically when every transporter has answered, or at ${formatDateTime(view.autoSave.at)} (${view.autoSave.minutes} minutes after the enquiry), and then go to Rate approval.`
            : `The ${view.autoSave.minutes}-minute limit has passed. Quotations are saved as soon as the first clear quote arrives.`}
        </p>
      )}
      {!atQuotations && (
        <p className="agent-panel__autosave">
          Quotations are saved. Approve one of the saved quotes below or in Step 4; replies that arrived later are shown for
          reference only.
        </p>
      )}

      <ol className="agent-quotes">
        {view.quotes.map((q) => {
          const badge = STATE_BADGE[q.state];
          const check = vettingFor(vetting, q.transporterId);
          return (
            <li key={q.transporterId} className={`agent-quote agent-quote--${q.state}`}>
              <div className="agent-quote__rank" aria-label={q.rank ? `Rank ${q.rank}` : 'Not ranked'}>
                {q.rank ?? '–'}
              </div>
              <div className="agent-quote__main">
                <div className="agent-quote__head">
                  <strong>{q.name}</strong>
                  {q.rank === 1 && <Badge tone="success">Lowest</Badge>}
                  <Badge tone={badge.tone}>{badge.text}</Badge>
                  {check && <Badge tone={VETTING_TONE[check.status]}>{check.statusLabel}</Badge>}
                  {q.state === 'no_reply' && q.remindersSent > 0 && (
                    <Badge tone="neutral">
                      {q.remindersSent} reminder{q.remindersSent > 1 ? 's' : ''} sent
                    </Badge>
                  )}
                </div>
                <p className="agent-quote__reason">{q.reason}</p>
                {q.replyText && (
                  <blockquote className="agent-quote__reply">
                    “{q.replyText}”{q.summary && <span className="agent-quote__summary"> · {q.summary}</span>}
                  </blockquote>
                )}
                {q.state === 'check' && q.step === 'confirm_high' && (
                  <p className="agent-quote__check">
                    {formatMoney(q.amount)} is far above the usual rate for this route, so it isn’t ranked. The agent asked{' '}
                    {q.name} on WhatsApp to confirm it. You can also confirm it with them and approve with the right rate.
                  </p>
                )}
                {q.state === 'check' && q.step !== 'confirm_high' && (
                  <p className="agent-quote__check">
                    {formatMoney(q.amount)} is too low for a full trip, so it isn’t ranked. The agent asked {q.name} on WhatsApp to
                    confirm the full amount (did they mean {formatMoney(q.amount * 1000)}?). You can also confirm it with them
                    and approve with the right rate.
                  </p>
                )}
                <p className="agent-quote__meta">
                  {q.delivery && (
                    <span className={q.delivery.status === 'failed' ? 'agent-quote__fail' : ''}>
                      Enquiry: {q.delivery.label}
                      {q.delivery.error ? ` (${q.delivery.error})` : ''}
                    </span>
                  )}
                  {q.repliedAt ? (
                    <span>Replied {formatDateTime(q.repliedAt)}</span>
                  ) : (
                    q.lastAskedAt && <span>Last asked {formatDateTime(q.lastAskedAt)}</span>
                  )}
                </p>

                {approving === q.transporterId && (
                  <div className="agent-quote__approve">
                    <Input
                      label="Final rate after negotiation (₹)"
                      inputMode="decimal"
                      icon={IndianRupee}
                      value={rate}
                      onChange={(e) => {
                        setRate(e.target.value);
                        setRateError('');
                      }}
                      error={rateError}
                      disabled={busy === 'approve'}
                    />
                    <Input
                      label={needsReason(vetting, q.transporterId) ? 'Reason for approving (required)' : 'Note'}
                      icon={MessageSquare}
                      placeholder={
                        needsReason(vetting, q.transporterId) ? 'Spoke to them, vehicle confirmed for the date' : 'Optional'
                      }
                      maxLength={250}
                      value={note}
                      onChange={(e) => {
                        setNote(e.target.value);
                        setNoteError('');
                      }}
                      error={noteError}
                      disabled={busy === 'approve'}
                    />
                    <div className="agent-panel__actions">
                      <Button variant="ghost" size="sm" onClick={() => setApproving(null)} disabled={busy === 'approve'}>
                        Cancel
                      </Button>
                      <Button size="sm" icon={CheckCircle2} loading={busy === 'approve'} onClick={() => confirm(q)}>
                        Approve {q.name}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
              <div className="agent-quote__side">
                <span className="agent-quote__amount">
                  {q.amount ? (q.state === 'check' ? `${formatMoney(q.amount)}?` : formatMoney(q.amount)) : '–'}
                </span>
                {!atQuotations && q.amount && !q.saved && <Badge tone="neutral">Not saved</Badge>}
                {canApprove(q) && approving !== q.transporterId && (
                  <Button size="sm" variant="secondary" onClick={() => open(q)} disabled={Boolean(busy)}>
                    Approve
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ol>

      {canRemind && (
        <div className="agent-panel__footer">
          <p className="agent-panel__hint">
            No reply yet from {view.waitingCount}. The agent reminds them automatically after{' '}
            {minutesLabel(view.reminder.afterMinutes)} without a reply (up to {view.reminder.max} times).
          </p>
          <Button variant="secondary" size="sm" icon={Bell} loading={busy === 'remind'} disabled={Boolean(busy)} onClick={onRemind}>
            Send reminder now
          </Button>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ Booking */

function BookingStep({ requirement, view, busy, onRemind, onBook }) {
  const td = view.tripDetails;
  const [values, setValues] = useState(null);
  const [errors, setErrors] = useState({});

  // Fill the form from what the transporter sent (until the user starts editing).
  const [edited, setEdited] = useState(false);
  useEffect(() => {
    if (td && !edited) {
      setValues({
        vehicleNo: td.vehicleNo,
        driverName: td.driverName,
        driverMobile: td.driverMobile,
        expectedReportingAt: td.expectedReportingAt,
      });
    }
  }, [td, edited]);

  if (!td) {
    return (
      <p className="agent-panel__hint">
        {requirement.rateApproval?.transporterName} has no WhatsApp conversation yet; the agent is asking for the vehicle and
        driver details. You can also fill the booking form below yourself.
      </p>
    );
  }

  const change = (e) => {
    setEdited(true);
    setValues((v) => ({ ...v, [e.target.name]: e.target.value }));
    setErrors((x) => ({ ...x, [e.target.name]: undefined }));
  };
  const submit = () => {
    const vehicleNo = values.vehicleNo.trim().toUpperCase().replace(/\s+/g, ' ');
    const driverMobile = normalizeMobile(values.driverMobile);
    const e = {};
    if (!VEHICLE_NO_RE.test(vehicleNo)) e.vehicleNo = 'Enter the vehicle number, like TN 70 AB 4521';
    if (!values.driverName.trim()) e.driverName = 'Enter the driver’s name';
    if (!driverMobile) e.driverMobile = 'Enter a 10-digit mobile number';

    if (Object.keys(e).length) return setErrors(e);
    return onBook({ vehicleNo, driverName: values.driverName.trim(), driverMobile, expectedReportingAt: values.expectedReportingAt });
  };

  return (
    <div className="agent-panel__section">
      <p className="agent-panel__intro">
        {td.complete ? (
          <>
            <Badge tone="success">Details received</Badge> {td.name} sent the vehicle and driver details on WhatsApp. The agent is
            booking the vehicle now and will confirm it to them on WhatsApp.
          </>
        ) : td.repliedAt ? (
          <>
            <Badge tone="warning">Waiting</Badge> {td.name} still has to send the {td.missing.join(' and ')}. The agent asked
            again.
          </>
        ) : (
          <>
            <Badge tone="warning">No reply arrived</Badge> The agent asked {td.name} for the vehicle and driver details
            {td.delivery ? ` (message: ${td.delivery.label.toLowerCase()})` : ''}.
            {td.remindersSent > 0 && ` ${td.remindersSent} reminder${td.remindersSent > 1 ? 's' : ''} sent.`}
          </>
        )}
        {!td.complete &&
          ` The vehicle is booked automatically once the vehicle number, driver name and driver mobile arrive` +
            (view.reminder ? `; reminders go out after ${view.reminder.afterMinutes} minutes without a reply (up to ${view.reminder.max}).` : '.')}
      </p>
      {td.replyText && <blockquote className="agent-quote__reply">“{td.replyText}”</blockquote>}

      {values && (
        <div className="agent-panel__grid">
          <Input label="Vehicle number" name="vehicleNo" icon={Truck} value={values.vehicleNo} onChange={change} error={errors.vehicleNo} placeholder="From WhatsApp" />
          <Input label="Expected reporting time" name="expectedReportingAt" type="datetime-local" icon={Clock} value={values.expectedReportingAt} onChange={change} />
          <Input label="Driver name" name="driverName" icon={User} value={values.driverName} onChange={change} error={errors.driverName} placeholder="From WhatsApp" />
          <Input label="Driver mobile" name="driverMobile" type="tel" icon={Phone} value={values.driverMobile} onChange={change} error={errors.driverMobile} placeholder="From WhatsApp" />
        </div>
      )}

      <div className="agent-panel__actions">
        {!td.complete && (
          <Button variant="secondary" icon={Bell} loading={busy === 'remind'} disabled={Boolean(busy)} onClick={onRemind}>
            Send reminder now
          </Button>
        )}
        <Button icon={Truck} loading={busy === 'book'} disabled={Boolean(busy) || !values} onClick={submit}>
          Book vehicle with these details
        </Button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ Test mode */

function SimulateReply({ view, stage, busy, onSend }) {
  const people =
    stage === STAGE.BOOKING
      ? view.tripDetails
        ? [{ value: String(view.tripDetails.transporterId), label: view.tripDetails.name }]
        : []
      : [...view.quotes].sort((a, b) => (a.pickOrder ?? 99) - (b.pickOrder ?? 99)).map((q) => ({ value: String(q.transporterId), label: q.name }));
  const [who, setWho] = useState('');
  const [text, setText] = useState('');
  if (!people.length) return null;
  const selected = people.some((p) => p.value === who) ? who : people[0].value;
  const example = stage === STAGE.BOOKING ? 'TN 70 AB 4521, driver Murugan K, 9840011223' : 'Rate 23,500 vehicle available';
  // The buttons under the latest message the agent sent this transporter: tap one as they would on WhatsApp.
  const lastWithButtons = view.log.find((m) => m.direction === 'out' && String(m.transporterId) === selected && m.buttons?.length);

  return (
    <details className="agent-sim">
      <summary>Simulate a WhatsApp reply (test mode)</summary>
      {lastWithButtons && (
        <div className="agent-sim__taps" role="group" aria-label="Tap a WhatsApp button">
          <span className="agent-sim__taps-label">Tap a button:</span>
          {lastWithButtons.buttons.map((title) => (
            <Button
              key={title}
              size="sm"
              variant="secondary"
              disabled={Boolean(busy)}
              onClick={() => onSend(Number(selected), title)}
            >
              {title}
            </Button>
          ))}
        </div>
      )}
      <div className="agent-sim__row">
        <Select label="From" options={people} value={selected} onChange={(e) => setWho(e.target.value)} />
        <Input label="Message" icon={MessageSquare} value={text} placeholder={example} onChange={(e) => setText(e.target.value)} />
      </div>
      <div className="agent-panel__actions">
        <Button
          size="sm"
          icon={Send}
          loading={busy === 'simulate'}
          disabled={Boolean(busy) || !text.trim()}
          onClick={() => onSend(Number(selected), text.trim())}
        >
          Receive this reply
        </Button>
      </div>
    </details>
  );
}

/* ------------------------------------------------------------------ Message log */

function MessageLog({ log }) {
  return (
    <details className="agent-log">
      <summary>WhatsApp messages ({log.length})</summary>
      <ol className="agent-log__list">
        {log.map((m) => (
          <li key={m.id} className={`agent-log__item agent-log__item--${m.direction}`}>
            <p className="agent-log__meta">
              {m.direction === 'in' ? `From ${m.transporter || 'unknown number'}` : `To ${m.transporter || '—'} · ${m.kind.replace('_', ' ')}`}
              {' · '}
              {formatDateTime(m.at)} · {m.statusLabel}
            </p>
            <p className="agent-log__body">{m.body}</p>
            {m.buttons?.length > 0 && (
              <ul className="agent-log__buttons" aria-label="Buttons sent with this message">
                {m.buttons.map((title) => (
                  <li key={title}>{title}</li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>
    </details>
  );
}
