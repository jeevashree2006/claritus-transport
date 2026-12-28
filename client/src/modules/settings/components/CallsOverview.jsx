/**
 * Above the "Reminder calls" settings: test mode or live, anything that would stop calls, and this month's results.
 * `version` changes after a save, so the warnings match the saved values.
 */
import { useEffect, useState } from 'react';
import { Alert, Button } from '../../../components/ui-kit';
import { getErrorMessage } from '../../../services/api';
import { callsService } from '../../agent/callsService';
import TestCallCard from './TestCallCard';

export default function CallsOverview({ version }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let cancelled = false;
    callsService
      .overview()
      .then((d) => {
        if (cancelled) return;
        setData(d);
        setError('');
      })
      .catch((err) => !cancelled && setError(getErrorMessage(err)));
    return () => {
      cancelled = true;
    };
  }, [version, reload]);

  const allowAll = async () => {
    if (!window.confirm('Allow reminder calls to every active transporter? Do this only if all of them have agreed to be called.')) return;
    setBusy(true);
    try {
      setDone(await callsService.allowAll());
      setReload((n) => n + 1);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (error) return <Alert tone="danger">{error}</Alert>;
  if (!data) return null;
  const { month } = data;
  return (
    <>
      {data.warnings.map((w) => (
        <Alert key={w} tone="warning" className="settings-notice">
          {w}
        </Alert>
      ))}
      <Alert tone="info" className="settings-notice" title={`${data.enabled ? 'Calling is on' : 'Calling is off'}${data.testMode ? ' (test mode: nobody is dialled)' : ''}`}>
        {data.allowed} transporters agreed to be called, {data.pilot} in the pilot. This month: {month.made} calls, {month.answered} answered,{' '}
        {month.replied} replied on WhatsApp after the call, {month.failed} failed.
      </Alert>
      <div className="settings-notice">
        <Button variant="secondary" onClick={allowAll} disabled={busy}>
          {busy ? 'Allowing…' : 'Allow all transporters'}
        </Button>{' '}
        {done}
      </div>
      {data.canTestCall && <TestCallCard />}
    </>
  );
}
