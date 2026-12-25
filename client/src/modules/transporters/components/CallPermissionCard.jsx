/**
 * Whether this transporter may be phoned by the automated reminder calls (FRD FR-TR-133, 174, 190, 191).
 * Nobody is called until an administrator records how they agreed.
 */
import { useEffect, useState } from 'react';
import { Phone, PhoneOff, Save } from 'lucide-react';
import { Alert, Badge, Button, Card, Input, Loader } from '../../../components/ui-kit';
import { getErrorMessage } from '../../../services/api';
import { callsService } from '../../agent/callsService';
import { formatDateTime } from '../utils/format';

export default function CallPermissionCard({ transporterId }) {
  const [saved, setSaved] = useState(null);
  const [note, setNote] = useState('');
  const [pilot, setPilot] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const show = (p) => {
    setSaved(p);
    setPilot(p.pilot);
    setNote(p.allowed ? p.note : ''); // after a stop, allowing again needs a new agreement
  };

  useEffect(() => {
    let cancelled = false;
    callsService
      .permission(transporterId)
      .then((p) => !cancelled && show(p))
      .catch((err) => !cancelled && setError(getErrorMessage(err)));
    return () => {
      cancelled = true;
    };
  }, [transporterId]);

  const save = async (allowed) => {
    if (allowed && !note.trim()) return setError('Write how and when they agreed to be called.');
    setBusy(allowed ? 'allow' : 'stop');
    setError('');
    setNotice('');
    try {
      const result = await callsService.setPermission(transporterId, {
        allowed,
        pilot: allowed && pilot,
        note: allowed ? note.trim() : 'Stopped by an administrator',
      });
      show(result.permission);
      setNotice(result.message);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy('');
    }
    return undefined;
  };

  return (
    <Card title="Reminder calls" icon={Phone}>
      <div className="tr-stack-sm">
        {error && <Alert tone="danger">{error}</Alert>}
        {notice && <Alert tone="success">{notice}</Alert>}
        {!saved && !error && <Loader showLabel label="Loading" />}
        {saved && (
          <>
            <div>
              <Badge tone={saved.allowed ? 'success' : 'neutral'}>{saved.allowed ? 'Calls allowed' : 'Not called'}</Badge>{' '}
              {saved.pilot && <Badge tone="info">In the pilot</Badge>}
            </div>
            {saved.changedAt && (
              <p className="tr-muted">
                {!saved.allowed && saved.note ? `${saved.note}. ` : ''}Changed by {saved.changedBy} on {formatDateTime(saved.changedAt)}
              </p>
            )}
            <Input
              label="How and when they agreed"
              placeholder="Agreed by phone with Murugan, 23 December"
              maxLength={300}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              disabled={Boolean(busy)}
            />
            <label className="tr-check">
              <input type="checkbox" checked={pilot} onChange={(e) => setPilot(e.target.checked)} disabled={Boolean(busy)} />
              In the pilot
            </label>
            <div className="tr-actions">
              <Button size="sm" icon={Save} loading={busy === 'allow'} disabled={Boolean(busy)} onClick={() => save(true)}>
                {saved.allowed ? 'Save' : 'Allow calls'}
              </Button>
              {saved.allowed && (
                <Button size="sm" variant="secondary" icon={PhoneOff} loading={busy === 'stop'} disabled={Boolean(busy)} onClick={() => save(false)}>
                  Stop calls
                </Button>
              )}
            </div>
          </>
        )}
      </div>
    </Card>
  );
}
