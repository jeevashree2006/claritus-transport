/**
 * Bulk bank details: paste the rows from Excel (or choose a CSV file), check them, send them for approval.
 * Nothing is paid or approved here. Every row waits for an admin to approve it, like bank details typed in the form.
 */
import { useEffect, useRef, useState } from 'react';
import { Download, Upload } from 'lucide-react';
import { Alert, Button, Modal } from '../../../components/ui-kit';
import { getErrorMessage } from '../../../services/api';
import { downloadExcel } from '../../../utils/exportExcel';
import { readBankSheet } from '../utils/bankSheet';
import { readPdfFile } from '../utils/pdfTable';
import { transportersService } from '../services/transportersService';

const TEMPLATE_COLUMNS = [
  { header: 'Code', value: (t) => t.code },
  { header: 'Transporter', value: (t) => t.name },
  { header: 'Account holder', value: () => '' },
  { header: 'Bank name (optional)', value: () => '' },
  { header: 'Account number', value: () => '' },
  { header: 'IFSC', value: () => '' },
];

const mask = (n) => (n.length > 4 ? `••••${n.slice(-4)}` : n);

export default function ImportBankModal({ onClose, onDone }) {
  const [transporters, setTransporters] = useState(null);
  const [text, setText] = useState('');
  const [sheet, setSheet] = useState(null); // { rows, problem } after Check
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [results, setResults] = useState(null);
  const fileRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    transportersService
      .list({ status: 'all' })
      .then((r) => !cancelled && setTransporters(r.items.map((t) => ({ code: t.code, name: t.name, mobile: t.mobile, whatsapp: t.whatsapp }))))
      .catch((e) => !cancelled && setError(getErrorMessage(e)));
    return () => {
      cancelled = true;
    };
  }, []);

  const check = (value = text) => {
    setError('');
    setSheet(readBankSheet(value, transporters || []));
  };

  const onFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError('');
    setNote('');
    let content;
    if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
      try {
        const pdf = await readPdfFile(file);
        if (!pdf.found) {
          setError('No bank details found in this PDF. It needs a table with Account Number and IFSC columns (a scanned image will not work).');
          return;
        }
        content = pdf.text;
        setNote(`${pdf.found} rows with bank details read from the PDF${pdf.skipped ? `, ${pdf.skipped} without bank details left out` : ''}. Check them below.`);
      } catch {
        setError('Could not read this PDF.');
        return;
      }
    } else {
      content = await file.text();
    }
    setText(content);
    check(content);
  };

  const good = sheet?.rows.filter((r) => !r.error) || [];
  const bad = sheet?.rows.filter((r) => r.error) || [];

  async function send() {
    setSending(true);
    setError('');
    try {
      const data = await transportersService.importBank(
        good.map(({ code, accountHolder, bankName, accountNumber, ifsc }) => ({ code, accountHolder, bankName, accountNumber, ifsc }))
      );
      setResults(data);
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setSending(false);
    }
  }

  const finish = () => {
    onDone(results ? `${results.submitted} bank details sent for approval.` : '');
  };

  return (
    <Modal
      title="Import bank details"
      size="lg"
      onClose={sending ? undefined : results ? finish : onClose}
      footer={
        results ? (
          <Button onClick={finish}>Done</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose} disabled={sending}>
              Cancel
            </Button>
            {sheet && !sheet.problem ? (
              <Button onClick={send} loading={sending} disabled={!good.length}>
                {`Send ${good.length} for approval`}
              </Button>
            ) : (
              <Button onClick={() => check()} disabled={!text.trim() || !transporters}>
                Check
              </Button>
            )}
          </>
        )
      }
    >
      <div className="tr-import">
        {error && <Alert tone="danger">{error}</Alert>}

        {results ? (
          <>
            <Alert tone={results.failed ? 'warning' : 'success'}>
              {`${results.submitted} sent for approval, ${results.unchanged} unchanged, ${results.failed} with problems.`}
            </Alert>
            <p className="tr-muted">Another admin approves each one on the transporter page before it can be used for payments.</p>
            {results.results.some((r) => r.status === 'error') && (
              <ul className="tr-import__errors">
                {results.results
                  .filter((r) => r.status === 'error')
                  .map((r) => (
                    <li key={r.code}>{`${r.code}: ${r.message}`}</li>
                  ))}
              </ul>
            )}
          </>
        ) : (
          <>
            <ol className="tr-import__steps">
              <li>
                Download the sheet, fill the bank details, and keep the heading row.{' '}
                <button
                  type="button"
                  className="tr-link"
                  disabled={!transporters}
                  onClick={() => downloadExcel('bank-details-sheet.xlsx', TEMPLATE_COLUMNS, transporters || [], { sheetName: 'Bank details' })}
                >
                  <Download size={14} aria-hidden="true" /> Download sheet
                </button>
              </li>
              <li>Copy the rows with the heading row from Excel and paste them below, or choose a PDF or CSV file.</li>
            </ol>
            <p className="tr-muted">
              Format the account number column as Text before typing, so Excel does not shorten long numbers. If the bank name is left empty, it is
              taken from the IFSC.
            </p>
            <textarea
              className="tr-import__text"
              rows={7}
              placeholder={'Code\tTransporter\tAccount holder\tAccount number\tIFSC'}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setSheet(null);
              }}
              aria-label="Pasted rows"
            />
            <div>
              <input ref={fileRef} type="file" accept=".pdf,.csv,.tsv,.txt,application/pdf,text/csv" hidden onChange={onFile} />
              <Button variant="secondary" icon={Upload} onClick={() => fileRef.current?.click()} disabled={!transporters}>
                Choose PDF or CSV file
              </Button>
            </div>

            {note && <Alert tone="info">{note}</Alert>}
            {sheet?.problem && <Alert tone="danger">{sheet.problem}</Alert>}
            {sheet && !sheet.problem && (
              <>
                <Alert tone={bad.length ? 'warning' : 'success'}>
                  {`${good.length} ready to send${bad.length ? `, ${bad.length} need fixing (they will be skipped)` : ''}.`}
                </Alert>
                <div className="tr-import__tablewrap">
                  <table className="tr-import__table">
                    <thead>
                      <tr>
                        <th>Row</th>
                        <th>Code</th>
                        <th>Transporter</th>
                        <th>Account holder</th>
                        <th>Account</th>
                        <th>IFSC</th>
                        <th>Check</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sheet.rows.map((r) => (
                        <tr key={r.line} className={r.error ? 'tr-import__bad' : ''}>
                          <td>{r.line}</td>
                          <td>{r.code || '–'}</td>
                          <td>{r.name || '–'}</td>
                          <td>{r.accountHolder || '–'}</td>
                          <td>{mask(r.accountNumber) || '–'}</td>
                          <td>{r.ifsc || '–'}</td>
                          <td>{r.error || 'OK'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
