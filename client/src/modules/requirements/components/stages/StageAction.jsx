/**
 * Renders the form for the requirement's current stage.
 * Adding behaviour to a stage means editing only that stage's form.
 */
import { useCallback } from 'react';
import { StageReloadContext } from '../../hooks/useStageSubmit';
import { requirementsService } from '../../services/requirementsService';
import BookingForm from './BookingForm';
import ClosedSummary from './ClosedSummary';
import DeliveryForm from './DeliveryForm';
import EnquiryForm from './EnquiryForm';
import PaymentForm from './PaymentForm';
import QuotationsForm from './QuotationsForm';
import RateApprovalForm from './RateApprovalForm';
import TripFollowUpForm from './TripFollowUpForm';

const FORMS = {
  2: EnquiryForm,
  3: QuotationsForm,
  4: RateApprovalForm,
  5: BookingForm,
  6: TripFollowUpForm,
  7: DeliveryForm,
  8: PaymentForm,
};

export default function StageAction({ requirement, onSaved, onChanged }) {
  const ref = requirement.requirementNo;
  // After a 409 conflict: load the latest copy so the form shows the current stage.
  const reload = useCallback(() => {
    if (!onChanged) return;
    requirementsService
      .get(ref)
      .then(onChanged)
      .catch(() => {}); // the form already shows the conflict message
  }, [ref, onChanged]);

  if (requirement.status !== 'open') return <ClosedSummary requirement={requirement} />;
  const Form = FORMS[requirement.currentStage];
  return Form ? (
    <StageReloadContext.Provider value={reload}>
      <Form requirement={requirement} onSaved={onSaved} />
    </StageReloadContext.Provider>
  ) : null;
}

