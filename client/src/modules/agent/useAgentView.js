/**
 * The AI agent's view of one requirement (quotes, trip details, ...), refreshed every few seconds,
 * for manual step forms that pre-fill from WhatsApp replies. Returns null until loaded, or when the
 * call fails, so forms keep working by hand.
 */
import { useEffect, useState } from 'react';
import agentService from './agentService';

export default function useAgentView(requirementNo, everyMs = 5000) {
  const [view, setView] = useState(null);

  useEffect(() => {
    if (!requirementNo) return undefined;
    let cancelled = false;
    const load = () =>
      agentService
        .get(requirementNo)
        .then((data) => !cancelled && setView(data))
        .catch(() => {});
    load();
    const timer = setInterval(load, everyMs);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [requirementNo, everyMs]);

  return view;
}
