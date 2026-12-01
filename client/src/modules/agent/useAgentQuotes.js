/**
 * The quotes the AI agent read from WhatsApp for one requirement, refreshed every few seconds,
 * so manual forms (Step 3 Quotations) can be filled in from the replies.
 *
 *   const agentQuotes = useAgentQuotes('REQ-0007');
 *   agentQuotes[transporterId] -> { amount, state }   state: 'quoted' | 'check' | 'replied' | 'declined' | 'no_reply'
 *
 * Returns {} when the agent didn't handle the requirement or the call fails, so the form works as before.
 */
import { useMemo } from 'react';
import useAgentView from './useAgentView';

const rupees = (n) => `₹${Number(n).toLocaleString('en-IN')}`;

/** Value to pre-fill: only clear quotes (an unclear "56" is left for the admin to type). */
export const agentQuoteValue = (q) => (q?.state === 'quoted' && q.amount ? String(q.amount) : '');

/** Line under the field saying what came in on WhatsApp. */
export function agentQuoteHint(q, city) {
  const what = !q
    ? ''
    : q.state === 'quoted'
      ? `From WhatsApp reply: ${rupees(q.amount)}`
      : q.state === 'check'
        ? `WhatsApp reply said "${q.amount}" – confirm the full amount`
        : q.state === 'declined'
          ? 'Declined on WhatsApp'
          : q.state === 'replied'
            ? 'Replied on WhatsApp without a rate'
            : 'No reply received on WhatsApp yet';
  return [city, what].filter(Boolean).join(' · ');
}

export default function useAgentQuotes(requirementNo, everyMs = 5000) {
  const view = useAgentView(requirementNo, everyMs);
  return useMemo(() => {
    const byId = {};
    for (const q of view?.quotes || []) byId[q.transporterId] = { amount: q.amount, state: q.state };
    return byId;
  }, [view]);
}
