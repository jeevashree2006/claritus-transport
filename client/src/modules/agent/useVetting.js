/**
 * Transporter check for one requirement's quotes, refreshed now and then (new quotes, AI summary).
 * Returns null until loaded or when the call fails, so screens work without it.
 *
 *   const vetting = useVetting('REQ-0007');
 *   vettingFor(vetting, transporterId) -> { status: 'new' | 'check' | 'proven', statusLabel, facts, ... }
 *
 * Several components on one page (the AI agent card and the Rate approval form) use it at the same
 * time; they share one request per requirement instead of each calling the server.
 */
import { useEffect, useState } from 'react';
import agentService from './agentService';

export const vettingFor = (vetting, transporterId) =>
  vetting?.candidates?.find((c) => c.transporterId === transporterId) || null;

/** A transporter marked "Check first" needs a written reason before approval. */
export const needsReason = (vetting, transporterId) => vettingFor(vetting, transporterId)?.status === 'check';

const SHARE_MS = 2000; // calls for the same requirement within this time share one request
const inflight = new Map(); // requirementNo -> { at, promise }

function fetchShared(requirementNo) {
  const hit = inflight.get(requirementNo);
  if (hit && Date.now() - hit.at < SHARE_MS) return hit.promise;
  const promise = agentService.vetting(requirementNo);
  inflight.set(requirementNo, { at: Date.now(), promise });
  promise.catch(() => inflight.delete(requirementNo));
  return promise;
}

export default function useVetting(requirementNo, { enabled = true, everyMs = 15000 } = {}) {
  const [vetting, setVetting] = useState(null);

  useEffect(() => {
    if (!requirementNo || !enabled) return undefined;
    let cancelled = false;
    let timer;
    const load = () =>
      fetchShared(requirementNo)
        .then((data) => {
          if (cancelled) return;
          setVetting(data);
          // The AI summary is written in the background: look again soon while it is pending.
          clearTimeout(timer);
          timer = setTimeout(load, data?.summary?.pending ? 3000 : everyMs);
        })
        .catch(() => {
          if (!cancelled) timer = setTimeout(load, everyMs);
        });
    load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [requirementNo, enabled, everyMs]);

  return vetting;
}
