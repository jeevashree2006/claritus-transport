/**
 * Delivery step: the POD (signed and stamped received copy, photo or PDF) comes only from the transporter on
 * WhatsApp - there is no manual upload here (test mode can simulate a WhatsApp POD). The AI agent reads it
 * and checks it against everything recorded for the trip (route, material, quantity, vehicle, driver,
 * transporter, dates, signature, stamp); the admin then verifies or rejects it by hand. The Delivery
 * form ("Verify POD") is only enabled once a document is verified.
 *
 * Self-contained (loads and refreshes its own data), so it can sit inside the Delivery form:
 *   <DeliveryDocuments requirementNo="REQ-0004" onViewChange={setAgentView} />
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Eye, FileText, MessageCircle, RefreshCw, ShieldCheck, XCircle } from 'lucide-react';
import { Alert, Badge, Button, Loader } from '../../components/ui-kit';
import { getErrorMessage } from '../../services/api';
import { formatDateTime } from '../requirements/utils/format';
import { agentService } from './agentService';
import './AgentPanel.css';

const ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf';
const MAX_BYTES = 8 * 1024 * 1024;

const FIELD_LABEL = {
  requirement_no: 'Requirement / sales order',
  vehicle_no: 'Vehicle number',
  transporter: 'Transporter',
  driver: 'Driver',
  from_place: 'From',
  to_place: 'To',
  material: 'Material',
  quantity: 'Quantity',
  date: 'Date',
  signature: 'Receiver signature',
  stamp: 'Company stamp',
};

const VERDICT = {
  match: { tone: 'success', text: 'AI: matches the trip' },
  mismatch: { tone: 'danger', text: 'AI: does not match' },
  unclear: { tone: 'warning', text: 'AI: needs a closer look' },
};

const CHECK_ICON = {
  match: <CheckCircle2 size={16} className="agent-doc__ok" aria-label="Matches" />,
  mismatch: <XCircle size={16} className="agent-doc__bad" aria-label="Does not match" />,
  not_found: <AlertTriangle size={16} className="agent-doc__unknown" aria-label="Not on the document" />,
};

const sizeLabel = (b) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

export default function DeliveryDocuments({ requirementNo, onViewChange, onLoadError }) {
  const [view, setViewState] = useState(null);
  // Tells the Delivery form when this section can't load, so the form doesn't stay blocked.
  const onLoadErrorRef = useRef(onLoadError);
  onLoadErrorRef.current = onLoadError;
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Only the newest request may update the screen (as in AgentPanel's refresh): a slow, older
  // poll must not overwrite a newer review or upload result.
  const seq = useRef(0);
  const showView = useCallback(
    (data) => {
      setViewState(data);
      onViewChange?.(data);
    },
    [onViewChange]
  );
  // Used by the review/upload actions: their result is the newest, so in-flight polls are dropped.
  const setView = useCallback(
    (data) => {
      seq.current += 1;
      showView(data);
    },
    [showView]
  );

  // Load now and every 5 seconds, so the AI result appears as soon as it is ready.
  useEffect(() => {
    let cancelled = false;
    const load = () => {
      const mine = ++seq.current;
      return agentService
        .get(requirementNo)
        .then((data) => {
          if (cancelled || mine !== seq.current) return;
          showView(data);
          setLoadError('');
          onLoadErrorRef.current?.('');
        })
        .catch((err) => {
          if (cancelled || mine !== seq.current) return;
          const message = getErrorMessage(err);
          setLoadError(message);
          onLoadErrorRef.current?.(message);
        });
    };
    load();
    const timer = setInterval(() => !document.hidden && load(), 5000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [requirementNo, showView]);


  const run = async (key, fn, doneMessage) => {
    setBusy(key);
    setError('');
    setNotice('');
    try {
      await fn();
      if (doneMessage) setNotice(doneMessage);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy('');
    }
  };

  if (!view) {
    return (
      <section className="agent-docs-section" aria-label="Delivery document">
        {loadError ? <Alert tone="danger">{loadError}</Alert> : <Loader showLabel label="Loading delivery documents" />}
      </section>
    );
  }
  return (
    <section className="agent-docs-section" aria-labelledby={`pod-docs-${requirementNo}`}>
      <h3 className="agent-docs-section__title" id={`pod-docs-${requirementNo}`}>
        <FileText size={18} aria-hidden="true" /> Delivery document (POD)
        <Badge tone="neutral">
          {view.readsWith === 'rules' || !view.readsWithLabel ? 'No AI reader: check by hand' : `Checked by ${view.readsWithLabel}`}
        </Badge>
      </h3>
      {error && <Alert tone="danger">{error}</Alert>}
      {notice && <Alert tone="success">{notice}</Alert>}
      <DocumentsBody requirementNo={requirementNo} view={view} busy={busy} run={run} setView={setView} />
    </section>
  );
}

function DocumentsBody({ requirementNo, view, busy, run, setView }) {
  const fileRef = useRef(null);
  const [pickError, setPickError] = useState('');
  const docs = view.documents || [];
  const verified = docs.some((d) => d.review.status === 'verified');
  const waitingDoc = docs.some((d) => d.review.status === 'pending');
  const asked = view.podRequests || [];
  const lastAsk = asked[0]; // newest first
  const modeRef = useRef('upload'); // which button opened the file picker: 'upload' or 'whatsapp' (test mode)

  const pick = (mode) => {
    modeRef.current = mode;
    fileRef.current?.click();
  };

  const upload = (file) => {
    setPickError('');
    if (!file) return;
    if (!ACCEPT.split(',').includes(file.type)) return setPickError('Choose a photo (JPG, PNG, WebP) or a PDF.');
    if (file.size > MAX_BYTES) return setPickError('The file is larger than 8 MB.');
    const viaWhatsApp = modeRef.current === 'whatsapp';
    return run(
      viaWhatsApp ? 'simulate' : 'upload',
      async () =>
        setView(
          viaWhatsApp
            ? await agentService.simulateWhatsAppDocument(requirementNo, file)
            : await agentService.uploadDocument(requirementNo, file)
        ),
      viaWhatsApp
        ? 'POD received on WhatsApp (test mode). The AI agent is checking it against the trip details.'
        : 'Document uploaded. The AI agent is checking it against the trip details.'
    ).finally(() => {
      if (fileRef.current) fileRef.current.value = '';
    });
  };

  return (
    <div className="agent-panel__section">
      <p className="agent-panel__intro">
        The POD comes only from the transporter on WhatsApp: the AI agent asks for it and attaches the photo or PDF
        they send here. It checks the document against this trip (vehicle, transporter, driver, route, material,
        quantity, date, signature and stamp). Then check it yourself and mark it verified, or reject it and the agent asks
        the transporter on WhatsApp for the correct POD.
      </p>

      {!verified && !waitingDoc && (
        <p className="agent-doc__asked">
          {lastAsk
            ? `Asked ${lastAsk.transporter || 'the transporter'} on WhatsApp for the POD on ${formatDateTime(lastAsk.at)}` +
              (asked.length > 1 ? ` (${asked.length} messages so far)` : '') +
              `. Reminders go out after ${view.podReminder?.afterMinutes ?? 5} minutes without a reply.`
            : 'The POD has not been requested on WhatsApp for this trip yet. It appears here when the transporter sends it on WhatsApp.'}
        </p>
      )}

      {/* Test mode only: pretend the transporter sent the POD on WhatsApp (live, it only comes from WhatsApp). */}
      {view.testMode && (
      <div className="agent-doc__upload">
        <input
          ref={fileRef}
          type="file"
          accept={ACCEPT}
          className="agent-doc__file"
          id={`pod-${requirementNo}`}
          onChange={(e) => upload(e.target.files?.[0])}
          disabled={Boolean(busy)}
        />
        <Button icon={MessageCircle} variant="secondary" loading={busy === 'simulate'} disabled={Boolean(busy)} onClick={() => pick('whatsapp')}>
          Simulate: transporter sends POD on WhatsApp
        </Button>
      </div>
      )}
      {pickError && <Alert tone="danger">{pickError}</Alert>}

      {!docs.length && <p className="agent-panel__hint">No POD received on WhatsApp yet.</p>}
      {verified && (
        <Alert tone="success" title="POD verified">
          Check the POD number and any damage below, then press “Verify POD” to move on to payment.
        </Alert>
      )}

      <ul className="agent-docs">
        {docs.map((d) => (
          <DocumentItem key={d.id} requirementNo={requirementNo} doc={d} busy={busy} run={run} setView={setView} />
        ))}
      </ul>
    </div>
  );
}

function DocumentItem({ requirementNo, doc, busy, run, setView }) {
  const [preview, setPreview] = useState('');
  const { ai, review } = doc;
  const result = ai.result;
  const isPdf = doc.mimeType === 'application/pdf';

  useEffect(() => () => preview && URL.revokeObjectURL(preview), [preview]);

  const show = () => {
    // Open the PDF tab now, while the click still counts, so pop-up blockers allow it.
    const tab = isPdf ? window.open('', '_blank') : null;
    if (tab) tab.opener = null;
    return run('preview', async () => {
      try {
        const url = await agentService.documentUrl(requirementNo, doc.id);
        if (!isPdf) return setPreview(url);
        if (tab) tab.location.href = url;
        else window.open(url, '_blank', 'noopener');
        setTimeout(() => URL.revokeObjectURL(url), 60000); // the tab has loaded it by then
        return undefined;
      } catch (err) {
        tab?.close();
        throw err;
      }
    });
  };



  return (
    <li className={`agent-doc agent-doc--${review.status}`}>
      <div className="agent-doc__head">
        <FileText size={18} aria-hidden="true" />
        <strong className="agent-doc__name">{doc.fileName}</strong>
        {doc.source === 'whatsapp' && <Badge tone="success">Sent on WhatsApp</Badge>}
        <span className="agent-panel__hint">
          {sizeLabel(doc.sizeBytes)} ·{' '}
          {doc.source === 'whatsapp'
            ? `sent by ${doc.sentBy || 'the transporter'} on ${formatDateTime(doc.uploadedAt)}`
            : `uploaded ${formatDateTime(doc.uploadedAt)} by ${doc.uploadedBy}`}
          {doc.caption && ` · “${doc.caption}”`}
        </span>
        <Button size="sm" variant="ghost" icon={Eye} onClick={show} disabled={Boolean(busy)}>
          {isPdf ? 'Open PDF' : preview ? 'Shown below' : 'Show'}
        </Button>
      </div>
      {preview && <img className="agent-doc__preview" src={preview} alt={`Delivery document ${doc.fileName}`} />}

      {/* ---- AI check ---- */}
      <div className="agent-doc__ai">
        {(ai.status === 'pending' || ai.status === 'checking') && (
          <Loader showLabel label="The AI agent is reading the document and checking it against the trip…" />
        )}
        {ai.status === 'skipped' && (
          <p className="agent-panel__hint">No AI reader is configured, so check the document against the trip by hand.</p>
        )}
        {ai.status === 'failed' && (
          <Alert tone="warning" title="The AI agent could not read this document">
            {ai.error} Check it by hand, or try again.
          </Alert>
        )}
        {ai.status === 'done' && result && (
          <>
            <div className="agent-doc__verdict">
              <Badge tone={VERDICT[ai.verdict]?.tone || 'neutral'}>{VERDICT[ai.verdict]?.text || 'AI checked'}</Badge>
              {result.documentType && <span className="agent-panel__hint">{result.documentType}</span>}
              {ai.model && <span className="agent-panel__hint">· read by {ai.model}</span>}
            </div>
            {result.summary && <p className="agent-doc__summary">{result.summary}</p>}
            <div className="agent-doc__table-wrap">
              <table className="agent-doc__table">
                <thead>
                  <tr>
                    <th scope="col">Detail</th>
                    <th scope="col">On record</th>
                    <th scope="col">On the document</th>
                    <th scope="col">
                      <span className="sr-only">Result</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {result.checks.map((c) => (
                    <tr key={c.field} className={`agent-doc__row--${c.status}`}>
                      <th scope="row">{FIELD_LABEL[c.field] || c.field}</th>
                      <td>{c.expected || '–'}</td>
                      <td>
                        {c.found || <span className="agent-panel__hint">not on the document</span>}
                        {c.note && c.status !== 'match' && <div className="agent-panel__hint">{c.note}</div>}
                      </td>
                      <td>{CHECK_ICON[c.status]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {(result.extracted?.document_number || result.extracted?.received_by || result.extracted?.damage_remarks) && (
              <p className="agent-panel__hint">
                {result.extracted.document_number && <>Document no. {result.extracted.document_number}. </>}
                {result.extracted.received_by && <>Received by {result.extracted.received_by}. </>}
                {result.extracted.damage_remarks && <>Remarks: {result.extracted.damage_remarks}</>}
              </p>
            )}
          </>
        )}
        {(ai.status === 'done' || ai.status === 'failed') && (
          <Button
            size="sm"
            variant="ghost"
            icon={RefreshCw}
            disabled={Boolean(busy)}
            onClick={() =>
              run('recheck', async () => setView(await agentService.recheckDocument(requirementNo, doc.id)), 'The AI agent will check it again.')
            }
          >
            Check again
          </Button>
        )}
      </div>

      {/* ---- admin's own check ---- */}
      <div className="agent-doc__review">
        {review.status !== 'pending' && (
          <p className={review.status === 'verified' ? 'agent-doc__reviewed' : 'agent-doc__rejected'}>
            {review.status === 'verified' ? <ShieldCheck size={16} aria-hidden="true" /> : <XCircle size={16} aria-hidden="true" />}{' '}
            {review.status === 'verified' ? 'Verified' : 'Rejected'} by {review.by} {review.at && `on ${formatDateTime(review.at)}`}
            {review.note && `: ${review.note}`}
          </p>
        )}
        <p className="agent-panel__hint">Verify or reject this POD on the Overview tab (Step 7: Delivery).</p>
      </div>
    </li>
  );
}
