/**
 * POD details for the Step 7 Delivery form, from the agent view that <DeliveryDocuments> loads:
 * whether a document has been verified by the admin, and the POD number and damage remarks the
 * AI agent read from it (used to fill in the form).
 *
 *   const pod = podInfo(agentView);
 *   pod -> { loaded, uploaded, verified, podNumber, damageRemarks }
 */
export function podInfo(view) {
  const docs = view?.documents || [];
  const verified = docs.find((d) => d.review.status === 'verified');
  const extracted = (verified || docs[0])?.ai?.result?.extracted || {};
  return {
    loaded: Boolean(view),
    uploaded: docs.length > 0,
    verified: Boolean(verified),
    podNumber: String(extracted.document_number || '').toUpperCase().slice(0, 40),
    damageRemarks: String(extracted.damage_remarks || '').slice(0, 250),
  };
}

export default podInfo;
