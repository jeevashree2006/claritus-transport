/**
 * One requirement's agent workflow: the eight steps with what the AI agent and people did at each,
 * the transporters it asked, trip details, POD checks and the WhatsApp conversation.
 */
import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Bot, FileCheck2, MessageCircle, RefreshCw, Truck, User, Users } from 'lucide-react';
import { Alert, Badge, Button, Card, Loader, PageHeader } from '../../components/ui-kit';
import { getErrorMessage } from '../../services/api';
import { formatDate, formatDateTime, formatMoney, formatNumber, formatTonnes } from '../requirements/utils/format';
import { agentWorkflowService } from './agentWorkflowService';
import CallsCard from './CallsCard';

const OWNER = {
  agent: { label: 'AI agent', icon: Bot },
  you: { label: 'Your team', icon: User },
  transporter: { label: 'Transporter', icon: Truck },
  mix: { label: 'Transporter + your team', icon: Users },
};

const CONTACT = {
  waiting: { tone: 'warning', label: 'No reply yet' },
  replied: { tone: 'success', label: 'Replied' },
  declined: { tone: 'neutral', label: 'Declined' },
  closed: { tone: 'neutral', label: 'Closed' },
};

const KIND = {
  enquiry: 'Enquiry',
  reminder: 'Reminder',
  ack: 'Thank you',
  follow_up: 'Follow-up',
  trip_request: 'Trip details request',
  pod_request: 'POD request',
  pod_rejected: 'POD rejected',
  answer: 'Answer',
  to_manager: 'Sent to manager',
  reply: 'Reply',
  pod: 'POD',
};

const OUT_STATUS = { read: 'Read', delivered: 'Delivered', sent: 'Sent', queued: 'Queued', sending: 'Sending', failed: 'Not delivered' };

function StepTimeline({ steps }) {
  return (
    <ol className="aw-steps">
      {steps.map((s) => {
        const owner = OWNER[s.owner];
        return (
          <li key={s.no} className={`aw-step aw-step--${s.state}`}>
            <span className="aw-step__dot" aria-hidden="true">
              {s.no}
            </span>
            <div className="aw-step__body">
              <div className="aw-step__head">
                <h3 className="aw-step__title">{s.label}</h3>
                <span className="aw-owner">
                  <owner.icon size={14} aria-hidden="true" />
                  {owner.label}
                </span>
                {s.state === 'current' && <Badge tone="info">Now</Badge>}
                {s.state === 'done' && <span className="sr-only">(done)</span>}
              </div>
              <p className="aw-step__role">{s.agentRole}</p>
              {s.events.length > 0 && (
                <ul className="aw-events">
                  {s.events.map((e, i) => (
                    <li key={i} className={e.agent ? 'aw-event aw-event--agent' : 'aw-event'}>
                      <span className="aw-event__by">
                        {e.agent ? <Bot size={13} aria-hidden="true" /> : <User size={13} aria-hidden="true" />}
                        {e.by}
                      </span>
                      <span className="aw-event__text">{e.text}</span>
                      <time className="aw-event__at">{formatDateTime(e.at)}</time>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function Conversation({ messages }) {
  const names = useMemo(() => [...new Set(messages.map((m) => m.transporter).filter(Boolean))], [messages]);
  const [who, setWho] = useState('all');
  const shown = who === 'all' ? messages : messages.filter((m) => m.transporter === who);
  if (!messages.length) return <p className="aw-muted">No WhatsApp messages for this requirement.</p>;
  return (
    <>
      {names.length > 1 && (
        <div className="aw-chips" role="group" aria-label="Show messages for">
          {['all', ...names].map((n) => (
            <Button key={n} size="sm" variant={who === n ? 'primary' : 'secondary'} aria-pressed={who === n} onClick={() => setWho(n)}>
              {n === 'all' ? 'Everyone' : n}
            </Button>
          ))}
        </div>
      )}
      <ol className="aw-chat">
        {shown.map((m) => (
          <li key={m.id} className={`aw-msg aw-msg--${m.direction}`}>
            <span className="aw-msg__meta">
              {m.direction === 'out' ? `To ${m.transporter || '—'}` : `From ${m.transporter || 'unknown number'}`} · {KIND[m.kind] || m.kind.replace(/_/g, ' ')}
            </span>
            <span className="aw-msg__body">{m.body}</span>
            <span className="aw-msg__meta">
              {formatDateTime(m.at)}
              {m.direction === 'out' && (
                <span className={m.status === 'failed' ? 'aw-danger' : ''}>
                  {' · '}
                  {OUT_STATUS[m.status] || m.status}
                  {m.status === 'failed' && m.error ? ` (${m.error})` : ''}
                </span>
              )}
            </span>
          </li>
        ))}
      </ol>
    </>
  );
}

export default function WorkflowDetail({ requirementRef, nav }) {
  const [wf, setWf] = useState(null);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError('');
    agentWorkflowService
      .get(requirementRef)
      .then((data) => !cancelled && setWf(data))
      .catch((err) => !cancelled && setError(getErrorMessage(err)));
    return () => {
      cancelled = true;
    };
  }, [requirementRef, reloadKey]);

  const back = (
    <Button variant="ghost" size="sm" icon={ArrowLeft} onClick={nav.toList} className="aw-back">
      All requirements
    </Button>
  );
  if (error && !wf)
    return (
      <div className="aw-page">
        {back}
        <Alert tone="danger">{error}</Alert>
      </div>
    );
  if (!wf) return <Loader showLabel label="Loading the agent workflow" />;

  const r = wf.requirement;
  const done = wf.steps.filter((s) => s.state === 'done').length;

  return (
    <div className="aw-page">
      {back}
      <PageHeader
        title={`${r.requirementNo}: ${r.route}`}
        subtitle={`${r.material}, ${formatTonnes(r.quantityTonnes)} · ${r.vehicle} · loading ${formatDate(r.loadingDate)}${r.distanceKm ? ` · ${formatNumber(r.distanceKm)} km` : ''}`}
        actions={<Button variant="ghost" size="sm" icon={RefreshCw} onClick={() => setReloadKey((k) => k + 1)} aria-label="Refresh" title="Refresh" />}
      />
      {/* A failed refresh: keep showing the last data, with the error above it. */}
      {error && (
        <Alert tone="danger" title="Couldn’t refresh">
          {error}
        </Alert>
      )}


      <div className="aw-summary">
        <div>
          <span className="aw-summary__label">Progress</span>
          <span className="aw-summary__value">{r.status === 'open' ? `${done} of 8 steps done` : r.status === 'cancelled' ? `Cancelled after ${done} of 8 steps` : 'Closed'}</span>
          <span className="aw-progress" aria-hidden="true">
            <span style={{ width: `${(done / 8) * 100}%` }} />
          </span>
        </div>
        <div>
          <span className="aw-summary__label">Now at</span>
          <span className="aw-summary__value">{r.status === 'open' ? `${r.stage}. ${r.stageLabel}` : r.status === 'cancelled' ? 'Cancelled' : 'Paid and closed'}</span>
        </div>
        <div>
          <span className="aw-summary__label">AI agent</span>
          <span className="aw-summary__value">{wf.agent ? wf.agent.label : 'Not started yet'}</span>
          {wf.agent?.note && <span className="aw-sub">{wf.agent.note}</span>}
        </div>
        <div>
          <span className="aw-summary__label">Created</span>
          <span className="aw-summary__value">{formatDateTime(r.createdAt)}</span>
          {r.createdBy && <span className="aw-sub">by {r.createdBy}</span>}
        </div>
      </div>

      <div className="aw-two-col">
        <Card title="Step by step" icon={Bot}>
          <StepTimeline steps={wf.steps} />
        </Card>

        <div className="aw-stack">
          <Card title={`Transporters asked (${wf.transporters.length})`} icon={Users}>
            {wf.transporters.length ? (
              <ul className="aw-people">
                {wf.transporters.map((t) => (
                  <li key={t.name}>
                    <div className="aw-people__row">
                      <span className="aw-strong">{t.name}</span>
                      <Badge tone={CONTACT[t.status]?.tone || 'neutral'}>{CONTACT[t.status]?.label || t.status}</Badge>
                      <span className="aw-people__amount">{t.quote ? formatMoney(t.quote) : '–'}</span>
                    </div>
                    {t.reason && <span className="aw-sub">{t.reason}</span>}
                    {t.summary && <span className="aw-sub">“{t.summary}”</span>}
                    <span className="aw-sub">
                      {t.repliedAt ? `Replied ${formatDateTime(t.repliedAt)}` : `Asked ${formatDateTime(t.askedAt)}`}
                      {t.reminders ? ` · ${t.reminders} reminder${t.reminders === 1 ? '' : 's'}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="aw-muted">The agent has not asked anyone for this requirement.</p>
            )}
          </Card>

          {wf.tripDetails && (
            <Card title="Vehicle and driver" icon={Truck}>
              <dl className="aw-dl">
                <dt>Transporter</dt>
                <dd>{wf.tripDetails.name}</dd>
                <dt>Vehicle</dt>
                <dd>{wf.tripDetails.vehicleNo || 'Not sent yet'}</dd>
                <dt>Driver</dt>
                <dd>{wf.tripDetails.driverName || 'Not sent yet'}</dd>
                <dt>Driver mobile</dt>
                <dd>{wf.tripDetails.driverMobile || 'Not sent yet'}</dd>
              </dl>
            </Card>
          )}

          {wf.documents.length > 0 && (
            <Card title="POD checks" icon={FileCheck2}>
              <ul className="aw-people">
                {wf.documents.map((d, i) => (
                  <li key={i}>
                    <div className="aw-people__row">
                      <span className="aw-strong aw-clip">{d.fileName}</span>
                      {d.verdict && <Badge tone={d.verdict === 'match' ? 'success' : d.verdict === 'mismatch' ? 'danger' : 'warning'}>AI: {d.verdict}</Badge>}
                      {d.review && <Badge tone={d.review === 'verified' ? 'success' : d.review === 'rejected' ? 'danger' : 'neutral'}>{d.review}</Badge>}
                    </div>
                    <span className="aw-sub">
                      {d.source === 'whatsapp' ? 'Sent on WhatsApp' : 'Uploaded'} · {formatDateTime(d.at)}
                      {d.reviewNote ? ` · ${d.reviewNote}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {/* Administrator only: the server leaves the calls out for the Managing Director. */}
          {wf.calls && <CallsCard calls={wf.calls} onChanged={() => setReloadKey((k) => k + 1)} />}

          <Card title={`WhatsApp conversation (${wf.messages.length})`} icon={MessageCircle}>
            <Conversation messages={wf.messages} />
          </Card>
        </div>
      </div>
    </div>
  );
}
