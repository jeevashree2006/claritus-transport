/**
 * The AI agent's view of one requirement (quotes, trip details, ...), refreshed every few seconds,
 * for manual step forms that pre-fill from WhatsApp replies. Returns null until loaded, or when the
 * call fails, so forms keep working by hand.
 */
import { useEffect, useState } from 'react';
import agentService from './agentService';

export default function useAgentView(requirementNo, everyMs = 5000) {
  const [view, setView] = useState(null);

  // Another requirement: forget the old one's view.
  useEffect(() => setView(null), [requirementNo]);

  useEffect(() => {
    if (!requirementNo) return undefined;
    let cancelled = false;
    let seq = 0;
    const load = () => {
      if (document.hidden) return undefined; // no polling in a background tab
      const mine = ++seq;
      return agentService
        .get(requirementNo)
        .then((data) => !cancelled && mine === seq && setView(data))
        .catch(() => {});
    };
    load();
    const timer = setInterval(load, everyMs);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [requirementNo, everyMs]);

  return view;
}
