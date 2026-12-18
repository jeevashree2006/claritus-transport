/**
 * Quotations step: "Other transporters". The AI agent asks only the usual transporters (those who did
 * this route before). Here the admin adds anyone else - a new transporter, say - with one click on "Add":
 * the same WhatsApp enquiry is sent to them at once and their name appears in the Quotations form.
 */
import { useContext, useEffect, useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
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
  const [query, setQuery] = useState('');
  const [addingId, setAddingId] = useState(null);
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

  const close = () => {
    if (addingId) return;
    setOpen(false);
    setQuery('');
    setError('');
  };

  // One click: the enquiry goes out on WhatsApp now and the transporter gets a quote field in this step.
  const add = async (t) => {
    setAddingId(t.id);
    setError('');
    try {
      const result = await agentService.invite(ref, [t.id]);
      setDone(result.message);
      setList((prev) => (prev || []).filter((x) => x.id !== t.id));
      reload?.();
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setAddingId(null);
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
      {done && !open && <Alert tone="success">{done}</Alert>}

      {open && (
        <Modal
          title="Ask other transporters"
          onClose={close}
          footer={
            <Button type="button" onClick={close} disabled={Boolean(addingId)}>
              Done
            </Button>
          }
        >
          <p className="other-transporters__intro">
            These transporters were not sent the enquiry for {ref}. Press + Add: the AI agent sends them the same
            WhatsApp enquiry straight away and their name appears in the Quotations list.
          </p>
          {done && <Alert tone="success">{done}</Alert>}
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
                    <div className="other-transporters__item">
                      <span className="other-transporters__name">
                        {t.name}
                        <small>{[t.city, experience(t)].filter(Boolean).join(' · ')}</small>
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        icon={Plus}
                        onClick={() => add(t)}
                        loading={addingId === t.id}
                        disabled={Boolean(addingId) && addingId !== t.id}
                      >
                        Add
                      </Button>
                    </div>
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
