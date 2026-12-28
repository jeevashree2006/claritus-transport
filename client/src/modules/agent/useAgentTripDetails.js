/**
 * Vehicle and driver details the approved transporter sent on WhatsApp, refreshed every few seconds,
 * so the Step 5 Booking form can be filled in from the chat.
 *
 *   const trip = useAgentTripDetails('REQ-0010');
 *   trip -> { vehicleNo, driverMobile, missing, complete, asked } (empty strings until sent)
 *
 * Once these details have arrived the AI agent books the vehicle itself; the form is only a fallback.
 */
import { useMemo } from 'react';
import useAgentView from './useAgentView';

const EMPTY = { vehicleNo: '', driverMobile: '', missing: [], complete: false, asked: false };

export default function useAgentTripDetails(requirementNo, everyMs = 5000) {
  const view = useAgentView(requirementNo, everyMs);
  return useMemo(() => {
    const td = view?.tripDetails;
    if (!td) return EMPTY;
    return {
      vehicleNo: td.vehicleNo || '',
      driverMobile: td.driverMobile || '',
      missing: td.missing || [],
      complete: Boolean(td.complete),
      asked: true,
    };
  }, [view]);
}

/** Line under a Booking field saying whether it came from WhatsApp. */
export function tripFieldHint(trip, field) {
  if (!trip.asked) return undefined;
  if (trip[field]) return 'From WhatsApp chat';
  return 'Waiting for the transporter on WhatsApp';
}
