/**
 * Shared submit logic for the stage forms: loading flag, server message and field errors.
 *
 *   const { submitting, error, fieldErrors, setFieldErrors, submit } = useStageSubmit(onSaved);
 *   submit(() => requirementsService.sendEnquiry(ref, payload));
 *
 * On a 409 (someone else moved the requirement on) the requirement is re-loaded
 * through StageReloadContext, so the form isn't left stale.
 */
import { createContext, useCallback, useContext, useState } from 'react';
import { getErrorMessage } from '../../../services/api';
import { getFieldErrors } from '../services/requirementsService';

/** Provided by StageAction: re-loads the requirement without the "saved" message. */
export const StageReloadContext = createContext(null);

export default function useStageSubmit(onSaved) {
  const reload = useContext(StageReloadContext);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});

  const submit = useCallback(
    async (request) => {
      setSubmitting(true);
      setError('');
      try {
        const updated = await request();
        setFieldErrors({});
        onSaved(updated);
      } catch (err) {
        setFieldErrors(getFieldErrors(err));
        setError(getErrorMessage(err));
        if (err?.response?.status === 409) reload?.();
      } finally {
        setSubmitting(false);
      }
    },
    [onSaved, reload]

  );

  return { submitting, error, setError, fieldErrors, setFieldErrors, submit };
}
