/**
 * Vehicle and driver details the approved transporter sent on WhatsApp, refreshed every few seconds,
 * so the Step 5 Booking form can be filled in from the chat.
 *
 *   const trip = useAgentTripDetails('REQ-0010');
 *   trip -> { vehicleNo, driverName, driverMobile, expectedReportingAt, missing, complete, asked } (empty strings until sent)
 *
 * Once all three details have arrived the AI agent books the vehicle itself; the form is only a fallback.
 */
import { useMemo } from 'react';
import useAgentView from './useAgentView';

const EMPTY = { vehicleNo: '', driverName: '', driverMobile: '', expectedReportingAt: '', missing: [], complete: false, asked: false };

export default function useAgentTripDetails(requirementNo, everyMs = 5000) {
  const view = useAgentView(requirementNo, everyMs);
  return useMemo(() => {
    const td = view?.tripDetails;
    if (!td) return EMPTY;
    return {
      vehicleNo: td.vehicleNo || '',
      driverName: td.driverName || '',
      driverMobile: td.driverMobile || '',
      expectedReportingAt: td.expectedReportingAt || '',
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
  return field === 'expectedReportingAt' ? undefined : 'Waiting for the transporter on WhatsApp';
}
