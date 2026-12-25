/**
 * Automated reminder calls about one requirement: who was called, when, in which language and how it ended.
 * In test mode a placed call can be tried out here: answer it, read what is spoken and press keys.
 */
import { useState } from 'react';
import { Phone, PhoneCall, PhoneOff } from 'lucide-react';
import { Alert, Badge, Button, Card } from '../../components/ui-kit';
import { getErrorMessage } from '../../services/api';
import { callsService } from '../agent/callsService';
import { formatDateTime } from '../requirements/utils/format';

const STATUS = {
  queued: { tone: 'neutral', label: 'Queued' },
  placed: { tone: 'info', label: 'Placed' },
  answered: { tone: 'success', label: 'Answered' },
  not_answered: { tone: 'warning', label: 'Not answered' },
  busy: { tone: 'warning', label: 'Busy' },
  failed: { tone: 'danger', label: 'Failed' },
  cancelled: { tone: 'neutral', label: 'Cancelled' },
};
const LANGUAGE = { ta: 'Tamil', te: 'Telugu', en: 'English' };
const KEYS = { language: ['1', '2', '3'], message: ['8', '9'] };
const KEY_LABEL = { 1: '1 Tamil', 2: '2 Telugu', 3: '3 English', 8: '8 Repeat', 9: '9 Stop calls' };

function TryCall({ call, onDone }) {
  const [heard, setHeard] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const act = async (action, key) => {
    setBusy(true);
    setError('');
    try {
      const next = await callsService.simulate(call.id, action, key);
      if (next) setHeard(next);
      else if (action === 'key') {
        await callsService.simulate(call.id, 'hang_up');
        onDone();
      } else onDone();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const button = (label, action, key, icon) => (
    <Button key={label} size="sm" variant="secondary" icon={icon} disabled={busy} onClick={() => act(action, key)}>
      {label}
    </Button>
  );

  return (
    <div className="aw-call-try">
      <span className="aw-sub">Test mode: nobody was dialled. Act as the transporter:</span>
      {error && <Alert tone="danger">{error}</Alert>}
      {heard && (
        <div className="aw-msg aw-msg--in" aria-live="polite">
          {heard.parts.map((p) => (
            <span key={p.lang} lang={p.lang} className="aw-msg__body">
              {p.text}
            </span>
          ))}
        </div>
      )}
      <div className="aw-chips">
        {!heard && button('Answer the call', 'open', '', PhoneCall)}
        {!heard && button('Don’t answer', 'not_answered', '', PhoneOff)}
        {!heard && button('Line busy', 'busy')}
        {heard?.expectsKey && KEYS[heard.kind].map((k) => button(KEY_LABEL[k], 'key', k))}
        {heard?.kind === 'language' && button('Press nothing', 'key', '')}
        {heard && button('Hang up', 'hang_up', '', PhoneOff)}
      </div>
    </div>
  );
}

export default function CallsCard({ calls, onChanged }) {
  return (
    <Card title={`Reminder calls (${calls.length})`} icon={Phone}>
      {calls.length === 0 ? (
        <p className="aw-muted">No reminder calls for this requirement.</p>
      ) : (
        <ul className="aw-people">
          {calls.map((c) => (
            <li key={c.id}>
              <div className="aw-people__row">
                <span className="aw-strong">{c.transporter}</span>
                <Badge tone={STATUS[c.status].tone}>{STATUS[c.status].label}</Badge>
                {c.testMode && <Badge tone="neutral">Test</Badge>}
              </div>
              <span className="aw-sub">
                {[
                  `Call ${c.attempt}`,
                  formatDateTime(c.at),
                  LANGUAGE[c.language],
                  c.durationSeconds !== null && `${c.durationSeconds} seconds`,
                  c.keyPressed && `pressed ${[...c.keyPressed].join(', ')}`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
              {c.note && <span className={`aw-sub ${c.status === 'failed' ? 'aw-danger' : ''}`}>{c.note}</span>}
              {c.message && (
                <details className="aw-call-text">
                  <summary>What was said</summary>
                  <p>{c.message}</p>
                </details>
              )}
              {c.canSimulate && <TryCall call={c} onDone={onChanged} />}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
