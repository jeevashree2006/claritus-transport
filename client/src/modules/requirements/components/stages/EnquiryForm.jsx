/**
 * Stage 2 - Enquiry. Nothing to choose here: the AI agent picks the transporters and sends the WhatsApp
 * enquiry by itself (see the agent card), and the requirement then moves to Quotations on its own
 * (the agent card refreshes the page). Anyone else can be added at the Quotations step with "+ Other transporters".
 */
import { Loader } from '../../../../components/ui-kit';
import './StageForms.css';

export default function EnquiryForm({ requirement }) {
  return (
    <div className="stage-form" role="status">
      <p className="stage-form__intro">
        The AI agent is sending the enquiry on WhatsApp for {requirement.vehicleType.name}, {requirement.from.name} to{' '}
        {requirement.to.name}. This page moves to Quotations by itself once it is sent.
      </p>
      <Loader showLabel label="Sending the enquiry" />
    </div>
  );
}
