/**
 * Above the "Reminder calls" settings: test mode or live, anything that would stop calls, and this month's results.
 * `version` changes after a save, so the warnings match the saved values.
 */
import { useEffect, useState } from 'react';
import { Alert } from '../../../components/ui-kit';
import { getErrorMessage } from '../../../services/api';
import { callsService } from '../../agent/callsService';
import TestCallCard from './TestCallCard';

export default function CallsOverview({ version }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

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
  }, [version]);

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
      {data.canTestCall && <TestCallCard />}
    </>
  );
}
