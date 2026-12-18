/**
 * Quotations step: "Other transporters". The AI agent asks only the usual transporters (those who did
 * this route before). Here the admin can tick anyone else - a new transporter, say - and send them the
 * same WhatsApp enquiry. Their quote then shows in the Quotations form like everyone else's.
 */
import { useContext, useEffect, useMemo, useState } from 'react';
import { Plus, Send } from 'lucide-react';
import { Alert, Button, Modal, SearchInput } from '../../../../components/ui-kit';
import { getErrorMessage } from '../../../../services/api';
import { agentService } from '../../../agent/agentService';
import { StageReloadContext } from '../../hooks/useStageSubmit';

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

function experience(t) {
  if (t.routeTrips) return `Did ${plural(t.routeTrips, 'trip')} on this route`;
  if (t.allTrips) return `${plural(t.allTrips, 'trip')} with us, not on this route`;
  return 'New – no trips with us yet';
}

export default function OtherTransporters({ requirement }) {
  const reload = useContext(StageReloadContext);
  const ref = requirement.requirementNo;
  const [open, setOpen] = useState(false);
  const [list, setList] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [picked, setPicked] = useState(() => new Set());
  const [query, setQuery] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    setList(null);
    setLoadError('');
    agentService
      .otherTransporters(ref)
      .then((rows) => !cancelled && setList(rows))
      .catch((e) => !cancelled && setLoadError(getErrorMessage(e)));
    return () => {
      cancelled = true;
    };
  }, [open, ref]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (list || []).filter((t) => !q || `${t.name} ${t.city}`.toLowerCase().includes(q));
  }, [list, query]);

  const toggle = (id) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const close = () => {
    if (sending) return;
    setOpen(false);
    setPicked(new Set());
    setQuery('');
    setError('');
  };

  const send = async () => {
    setSending(true);
    setError('');
    try {
      const result = await agentService.invite(ref, [...picked]);
      setDone(result.message);
      setSending(false);
      close();
      reload?.(); // the new transporters get a quote field
    } catch (e) {
      setError(getErrorMessage(e));
      setSending(false);
    }
  };

  return (
    <div className="other-transporters">
      <button
        type="button"
        className="other-transporters__add"
        title="Send the same enquiry on WhatsApp to transporters who were not asked"
        onClick={() => {
          setDone('');
          setOpen(true);
        }}
      >
        <span className="other-transporters__plus" aria-hidden="true">
          <Plus size={14} strokeWidth={3} />
        </span>
        <span className="other-transporters__add-text">
          Other transporters
          <small>Ask someone new</small>
        </span>
      </button>
      {done && <Alert tone="success">{done}</Alert>}

      {open && (
        <Modal
          title="Ask other transporters"
          onClose={close}
          footer={
            <>
              <Button type="button" variant="ghost" onClick={close} disabled={sending}>
                Cancel
              </Button>
              <Button type="button" icon={Send} onClick={send} loading={sending} disabled={!picked.size}>
                {picked.size ? `Send enquiry to ${plural(picked.size, 'transporter')}` : 'Send enquiry'}
              </Button>
            </>
          }
        >
          <p className="other-transporters__intro">
            These transporters were not sent the enquiry for {ref}. Tick the ones to ask; the AI agent sends them the
            same WhatsApp message and their quote shows here when they reply.
          </p>
          {error && <Alert tone="danger">{error}</Alert>}
          {loadError && <Alert tone="danger">{loadError}</Alert>}
          {!list && !loadError && <p className="other-transporters__empty">Loading transporters…</p>}
          {list && !list.length && (
            <p className="other-transporters__empty">
              Every active transporter with a WhatsApp number was already asked. Add a new one on the Transporters page.
            </p>
          )}
          {list && list.length > 0 && (
            <>
              {list.length > 6 && (
                <SearchInput value={query} onChange={setQuery} placeholder="Search by name or city" />
              )}
              <ul className="other-transporters__list">
                {shown.map((t) => (
                  <li key={t.id}>
                    <label className={`other-transporters__item${picked.has(t.id) ? ' other-transporters__item--on' : ''}`}>
                      <input type="checkbox" checked={picked.has(t.id)} onChange={() => toggle(t.id)} disabled={sending} />
                      <span className="other-transporters__name">
                        {t.name}
                        <small>{[t.city, experience(t)].filter(Boolean).join(' · ')}</small>
                      </span>
                    </label>
                  </li>
                ))}
                {!shown.length && <li className="other-transporters__empty">No transporter matches “{query}”.</li>}
              </ul>
            </>
          )}
        </Modal>
      )}
    </div>
  );
}
