/**
 * Top-bar bell: shows the dashboard's "needs attention" alerts (late vehicles, PODs,
 * rates to approve, payments due, bank details to approve...) in a dropdown.
 * The badge shows how many alerts there are and is hidden when there are none.
 * Refreshes every minute and each time the dropdown is opened.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, CheckCircle2 } from 'lucide-react';
import { Button } from '../ui-kit';
import { ROLES } from '../../config/roles';
import { useAuth } from '../../context/AuthContext';
import AlertsList from '../../modules/dashboard/components/AlertsList';
import { dashboardService } from '../../modules/dashboard/services/dashboardService';

const REFRESH_MS = 60_000;
const ALLOWED = [ROLES.ADMIN, ROLES.MD]; // same roles the /dashboard API allows

export default function NotificationsBell() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [alerts, setAlerts] = useState(null); // null = not loaded yet
  const [error, setError] = useState(false);
  const boxRef = useRef(null);

  const allowed = ALLOWED.includes(user?.role);
  const canOpenRecords = user?.role === ROLES.ADMIN;

  const load = useCallback(async () => {
    try {
      const data = await dashboardService.get();
      setAlerts(data?.alerts || []);
      setError(false);
    } catch {
      setError(true);
    }
  }, []);

  useEffect(() => {
    if (!allowed) return undefined;
    load();
    const timer = setInterval(() => !document.hidden && load(), REFRESH_MS); // skip while the tab is hidden

    return () => clearInterval(timer);
  }, [allowed, load]);

  // Close on a click outside or on Escape.
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!allowed) return null;

  const count = alerts?.length || 0;
  const items = canOpenRecords ? alerts || [] : (alerts || []).map(({ to: _to, ...rest }) => rest);
  const label = count ? `Notifications: ${count} need attention` : 'Notifications';

  return (
    <div className="topbar__notify" ref={boxRef}>
      <Button
        variant="ghost"
        icon={Bell}
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        className="topbar__bell"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) load();
        }}
      />
      {count > 0 && (
        <span className="topbar__bell-badge" aria-hidden="true">
          {count > 9 ? '9+' : count}
        </span>
      )}

      {open && (
        <div className="topbar__notify-panel" role="dialog" aria-label="Notifications">
          <div className="topbar__notify-head">
            <span className="topbar__notify-title">Needs attention</span>
            {count > 0 && <span className="topbar__notify-count">{count}</span>}
          </div>

          {/* Clicking "View" on an alert closes the panel. */}
          <div
            className="topbar__notify-body"
            onClick={(e) => {
              if (e.target.closest('a')) setOpen(false);
            }}
          >
            {error && alerts === null && <p className="topbar__notify-empty">Notifications didn’t load. Try again.</p>}
            {!error && alerts === null && <p className="topbar__notify-empty">Loading…</p>}
            {alerts !== null && count === 0 && (
              <p className="topbar__notify-empty topbar__notify-empty--ok">
                <CheckCircle2 size={16} aria-hidden="true" />
                All clear – nothing needs attention.
              </p>
            )}
            {count > 0 && <AlertsList items={items} />}
          </div>
        </div>
      )}
    </div>
  );
}
