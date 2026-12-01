/**
 * Which transporters get the enquiry.
 *
 *  1. Transporters who did trips on this route before (either direction), most trips first,
 *     then the most recent trip. When at least one transporter has done the route, ONLY they
 *     get the enquiry (up to the maximum) - nobody else is added.
 *  2. Only if nobody has done this route before: transporters who took the most orders overall
 *     (most bookings first, then the most recent booking).
 *  3. If still fewer than the minimum (a brand-new system with little history): other active
 *     transporters, those based in the loading city first, so the enquiry always goes out.
 *
 * Only active transporters with a WhatsApp number are considered. Every pick carries a reason.
 */
import { agentConfig } from './agent.config.js';

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export async function selectTransporters(db, req) {
  const max = Math.max(agentConfig.maxTransporters, 1);
  const min = Math.min(Math.max(agentConfig.minTransporters, 1), max);

  const [rows] = await db.query(
    `SELECT t.id, t.name, t.city, t.whatsapp,
            COALESCE(rt.trips, 0) AS routeTrips, rt.lastTrip AS routeLast,
            COALESCE(al.trips, 0) AS allTrips, al.lastTrip AS allLast,
            (LOWER(TRIM(t.city)) = LOWER(TRIM(lf.name))) AS basedInLoadingCity
       FROM transporters t
       JOIN locations lf ON lf.id = ?
       LEFT JOIN (
         SELECT b.transporter_id, COUNT(*) AS trips, MAX(b.booked_at) AS lastTrip
           FROM requirement_bookings b JOIN requirements r ON r.id = b.requirement_id
          WHERE r.id <> ?
            AND ((r.from_location_id = ? AND r.to_location_id = ?) OR (r.from_location_id = ? AND r.to_location_id = ?))
          GROUP BY b.transporter_id
       ) rt ON rt.transporter_id = t.id
       LEFT JOIN (
         SELECT b.transporter_id, COUNT(*) AS trips, MAX(b.booked_at) AS lastTrip
           FROM requirement_bookings b WHERE b.requirement_id <> ?
          GROUP BY b.transporter_id
       ) al ON al.transporter_id = t.id
      WHERE t.is_active = 1 AND t.whatsapp IS NOT NULL AND TRIM(t.whatsapp) <> ''`,
    [req.from_location_id, req.id, req.from_location_id, req.to_location_id, req.to_location_id, req.from_location_id, req.id]
  );

  const time = (d) => (d ? new Date(d).getTime() : 0);
  const route = rows
    .filter((t) => t.routeTrips > 0)
    .sort((a, b) => b.routeTrips - a.routeTrips || time(b.routeLast) - time(a.routeLast) || a.name.localeCompare(b.name));
  const frequent = rows
    .filter((t) => !t.routeTrips && t.allTrips > 0)
    .sort((a, b) => b.allTrips - a.allTrips || time(b.allLast) - time(a.allLast) || a.name.localeCompare(b.name));
  const others = rows
    .filter((t) => !t.routeTrips && !t.allTrips)
    .sort((a, b) => Number(b.basedInLoadingCity) - Number(a.basedInLoadingCity) || a.name.localeCompare(b.name));

  const picks = [];
  const add = (t, kind, reason) => picks.length < max && picks.push({ id: t.id, name: t.name, whatsapp: t.whatsapp, kind, reason });

  for (const t of route) {
    add(t, 'route', `Did ${plural(t.routeTrips, 'trip')} on this route, last on ${fmtDate(t.routeLast)}`);
  }
  // Someone has done this route before: send only to them.
  const routeOnly = picks.length > 0;
  for (const t of routeOnly ? [] : frequent) {
    add(t, 'frequent', `Frequent transporter: ${plural(t.allTrips, 'order')} in total, last on ${fmtDate(t.allLast)}`);
  }
  if (!routeOnly && picks.length < min) {
    for (const t of others) {
      if (picks.length >= min) break;
      add(t, 'other', t.basedInLoadingCity ? 'No trips yet; based in the loading city' : 'No trips yet; added so enough transporters are asked');
    }
  }

  const counts = { route: 0, frequent: 0, other: 0 };
  for (const p of picks) counts[p.kind] += 1;
  const basis = !picks.length ? 'none' : counts.route === picks.length ? 'route' : counts.route === 0 && counts.other === 0 ? 'frequent' : 'mixed';

  // e.g. "1 did this route before, 3 have no trips yet"
  const summary = [
    counts.route && `${counts.route} did this route before`,
    counts.frequent && `${counts.route ? '' : 'nobody did this route before, so '}${counts.frequent} frequent transporter${counts.frequent === 1 ? '' : 's'}`,
    counts.other && `${counts.other} ha${counts.other === 1 ? 's' : 've'} no trips yet`,
  ]
    .filter(Boolean)
    .join(', ');
  return { picks, basis, summary };
}
