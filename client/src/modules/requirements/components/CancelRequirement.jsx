/**
 * "Cancel requirement" link + reason dialog. Shown for an open requirement; the server refuses
 * once a payment is recorded. The WhatsApp agent stops for it; nobody is messaged automatically.
 */
import { useState } from 'react';
import { Ban } from 'lucide-react';
import { Button, Input, Modal } from '../../../components/ui-kit';
import { getErrorMessage } from '../../../services/api';
import { requirementsService } from '../services/requirementsService';

const REASON_MAX = 250;

export default function CancelRequirement({ requirement, onCancelled }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (requirement.status !== 'open') return null;

  function close() {
    if (busy) return;
    setOpen(false);
    setError('');
  }

  async function submit(event) {
    event.preventDefault();
    const text = reason.trim();
    if (!text) return setError('Say why it is cancelled');
    if (text.length > REASON_MAX) return setError(`Keep it under ${REASON_MAX} characters`);
    setBusy(true);
    setError('');
    try {
      const { requirement: updated, message } = await requirementsService.cancel(requirement.requirementNo, text);
      setOpen(false);
      setReason('');
      onCancelled(updated, message);
    } catch (err) {
      setError(err?.response?.data?.data?.errors?.reason || getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button variant="secondary" size="sm" icon={Ban} onClick={() => setOpen(true)}>
        Cancel requirement
      </Button>
      {open && (
        <Modal
          title={`Cancel ${requirement.requirementNo}?`}
          size="sm"
          onClose={close}
          footer={
            <>
              <Button variant="secondary" onClick={close} disabled={busy}>
                Keep it
              </Button>
              <Button variant="danger" type="submit" form="req-cancel-form" loading={busy}>
                Cancel requirement
              </Button>
            </>
          }
        >
          <form id="req-cancel-form" onSubmit={submit} noValidate>
            <p style={{ marginTop: 0, marginBottom: 12 }}>
              This can’t be undone. The WhatsApp agent stops for this requirement. A booked transporter is not
              messaged – call them yourself.
            </p>
            <Input
              label="Reason"
              placeholder="Order called off by the customer"
              value={reason}
              error={error}
              maxLength={REASON_MAX}
              onChange={(e) => setReason(e.target.value)}
              autoFocus
            />
          </form>
        </Modal>
      )}
    </>
  );
}
