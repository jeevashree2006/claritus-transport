/**
 * "Change password" dialog for the signed-in user. The passwords are typed here, sent once over HTTPS to
 * POST /api/auth/change-password and never stored or shown anywhere else.
 */
import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { Alert, Button, Input, Modal } from '../ui-kit';
import { getErrorMessage } from '../../services/api';
import { authService } from '../../services/authService';

export default function ChangePasswordModal({ onClose }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    const found = {};
    if (!current) found.current = 'Enter your current password.';
    if (!next) found.next = 'Enter a new password.';
    else if (next !== again) found.again = 'The two new passwords are not the same.';
    setErrors(found);
    setError('');
    if (Object.keys(found).length) return;
    setSaving(true);
    try {
      await authService.changePassword(current, next);
      setDone(true);
    } catch (err) {
      const fields = err?.response?.data?.data?.errors || {};
      setErrors({ current: fields.currentPassword, next: fields.newPassword });
      if (!fields.currentPassword && !fields.newPassword) setError(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title="Change password"
      size="sm"
      onClose={saving ? undefined : onClose}
      footer={
        done ? (
          <Button type="button" onClick={onClose}>
            Done
          </Button>
        ) : (
          <>
            <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" form="change-password-form" icon={KeyRound} loading={saving}>
              Change password
            </Button>
          </>
        )
      }
    >
      {done ? (
        <Alert tone="success">Your password is changed. Use the new one the next time you sign in.</Alert>
      ) : (
        <form id="change-password-form" className="change-password" onSubmit={submit} noValidate>
          {error && <Alert tone="danger">{error}</Alert>}
          <Input
            label="Current password"
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            error={errors.current}
            disabled={saving}
            required
          />
          <Input
            label="New password"
            type="password"
            autoComplete="new-password"
            hint="At least 10 characters, with a capital letter, a small letter and a number."
            value={next}
            onChange={(e) => setNext(e.target.value)}
            error={errors.next}
            disabled={saving}
            required
          />
          <Input
            label="New password again"
            type="password"
            autoComplete="new-password"
            value={again}
            onChange={(e) => setAgain(e.target.value)}
            error={errors.again}
            disabled={saving}
            required
          />
        </form>
      )}
    </Modal>
  );
}
