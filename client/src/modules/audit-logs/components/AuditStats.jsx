/**
 * Three counts at the top of the audit log. Each is a real count from the API (pageSize 1, only the total
 * is used) and each card applies its filter when clicked.
 */
import { useEffect, useState } from 'react';
import { CalendarClock, ListChecks, ShieldAlert } from 'lucide-react';
import { fetchAuditLogs } from '../services/auditLogService';
import { dayBoundary } from '../utils/auditFormat';

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const daysAgo = (n) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const count = (query) =>
  fetchAuditLogs({ ...query, page: 1, pageSize: 1 })
    .then((d) => d.total || 0)
    .catch(() => null);

export default function AuditStats({ options, onPick }) {
  const [counts, setCounts] = useState({});

  useEffect(() => {
    if (!options) return undefined;
    let cancelled = false;
    const t = today();
    const weekAgo = daysAgo(6);
    Promise.all([
      count({}),
      count({ from: dayBoundary(t), to: dayBoundary(t, true) }),
      count({ action: 'sign_in_failed', from: dayBoundary(weekAgo), to: dayBoundary(t, true) }),
    ]).then(([total, todayCount, failed]) => {
      if (!cancelled) setCounts({ total, today: todayCount, failed });
    });
    return () => {
      cancelled = true;
    };
  }, [options]);

  const t = today();
  const cards = [
    {
      key: 'total',
      icon: ListChecks,
      tone: 'primary',
      label: 'All entries',
      value: counts.total,
      pick: { from: '', to: '', userId: '', module: '', action: '', q: '' },
    },
    { key: 'today', icon: CalendarClock, tone: 'info', label: 'Today', value: counts.today, pick: { from: t, to: t } },
    {
      key: 'failed',
      icon: ShieldAlert,
      tone: counts.failed ? 'danger' : 'neutral',
      label: 'Failed sign-ins (7 days)',
      value: counts.failed,
      pick: { action: 'sign_in_failed', module: 'auth', from: daysAgo(6), to: t },
    },
  ];

  return (
    <div className="audit-stats">
      {cards.map(({ key, icon: Icon, tone, label, value, pick }) => (
        <button key={key} type="button" className={`audit-stat audit-stat--${tone}`} onClick={() => onPick(pick)}>
          <span className="audit-stat__icon" aria-hidden="true">
            <Icon size={20} />
          </span>
          <span className="audit-stat__body">
            <span className="audit-stat__value">{value === undefined ? '…' : value === null ? '–' : value.toLocaleString('en-IN')}</span>
            <span className="audit-stat__label">{label}</span>
          </span>
        </button>
      ))}
    </div>
  );
}
