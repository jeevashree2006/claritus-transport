/**
 * Which transporters get the enquiry.
 *
 *  1. Route-based transporters, either direction: first those who did trips on this route before
 *     (most trips first, then the most recent), then those who list this route under "Regular
 *     routes" on the Transporters page. When there is at least one route-based transporter, ONLY
 *     they get the enquiry (up to the maximum) - nobody else is added.
 *  2. Only if there is no route-based transporter: transporters who took the most orders overall
 *     (most bookings first, then the most recent booking).
 *  3. If still fewer than the minimum (a brand-new system with little history): other active
 *     transporters, those based in the loading city first, so the enquiry always goes out.
 *
 * Only active transporters with a WhatsApp number are considered. Every pick carries a reason.
 */
import { agentConfig } from './agent.config.js';

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Spellings of the same place, so "Bangalore" in Regular routes matches a "Bengaluru" requirement.
const PLACE_ALIASES = { bangalore: 'bengaluru', bengalooru: 'bengaluru', madras: 'chennai', pondicherry: 'puducherry', pondy: 'puducherry', trichy: 'tiruchirappalli', coimbatore: 'coimbatore', cbe: 'coimbatore' };
const placeKey = (name) => {
  const k = String(name || '').toLowerCase().replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
  return PLACE_ALIASES[k] || k;
};

/**
 * True when the free-text "Regular routes" (e.g. "Chennai - Bengaluru, Hosur to Pune") lists a route between
 * the two places, in either direction. Both ends must be named in the same route.
 */
export function listsRoute(regularRoutes, fromName, toName) {
  const from = placeKey(fromName);
  const to = placeKey(toName);
  if (!regularRoutes || !from || !to || from === to) return false;
  return String(regularRoutes)
    .split(/[,;\n|]+/)
    .some((route) => {
      const ends = route.split(/\s*(?:\u2013|\u2014|\u2192|->|-|\bto\b)\s*/i).map(placeKey).filter(Boolean);
      return ends.includes(from) && ends.includes(to);
    });
}

async function selectByRoute(db, req, region) {
  const [rows] = await db.query(
    `SELECT t.id, t.name, t.whatsapp, COALESCE(rt.trips, 0) AS routeTrips, COALESCE(al.trips, 0) AS allTrips
       FROM transporters t
       JOIN transporter_destinations td ON td.transporter_id = t.id AND td.location_id = ?
       LEFT JOIN (SELECT transporter_id, COUNT(*) AS trips FROM requirement_bookings b JOIN requirements r ON r.id = b.requirement_id
                   WHERE r.id <> ? AND r.from_location_id = ? AND r.to_location_id = ? GROUP BY transporter_id) rt ON rt.transporter_id = t.id
       LEFT JOIN (SELECT transporter_id, COUNT(*) AS trips FROM requirement_bookings WHERE requirement_id <> ? GROUP BY transporter_id) al ON al.transporter_id = t.id
      WHERE t.is_active = 1 AND t.whatsapp IS NOT NULL AND TRIM(t.whatsapp) <> '' AND LOWER(TRIM(t.region)) = LOWER(TRIM(?))
      ORDER BY routeTrips DESC, allTrips DESC, t.name`,
    [req.to_location_id, req.id, req.from_location_id, req.to_location_id, req.id, region]
  );
  const picks = rows.map((t) => ({ id: t.id, name: t.name, whatsapp: t.whatsapp, kind: 'route', reason: `Serves ${region} to this destination` }));
  const summary = picks.length ? `${picks.length} transporter${picks.length === 1 ? '' : 's'} serve this route` : `No active ${region} transporter serves this destination`;
  return { picks, basis: picks.length ? 'route' : 'none', summary };
}

export async function selectTransporters(db, req) {
  const max = Math.max(agentConfig.maxTransporters, 1);
  const min = Math.min(Math.max(agentConfig.minTransporters, 1), max);

  // A requirement from a loading point (it has a region) goes ONLY to the active transporters of that
  // region who serve the destination. Everybody who matches is asked; nobody else is.
  const [[loading]] = await db.query('SELECT region FROM locations WHERE id = ?', [req.from_location_id]);
  if (loading?.region) return selectByRoute(db, req, loading.region);

  const [rows] = await db.query(
    `SELECT t.id, t.name, t.city, t.whatsapp, t.regular_routes, lf.name AS fromName, lt.name AS toName,
            COALESCE(rt.trips, 0) AS routeTrips, rt.lastTrip AS routeLast,
            COALESCE(al.trips, 0) AS allTrips, al.lastTrip AS allLast,
            (LOWER(TRIM(t.city)) = LOWER(TRIM(lf.name))) AS basedInLoadingCity
       FROM transporters t
       JOIN locations lf ON lf.id = ?
       JOIN locations lt ON lt.id = ?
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
    [req.from_location_id, req.to_location_id, req.id, req.from_location_id, req.to_location_id, req.to_location_id, req.from_location_id, req.id]
  );

  const time = (d) => (d ? new Date(d).getTime() : 0);
  const listed = (t) => listsRoute(t.regular_routes, t.fromName, t.toName);
  const route = rows
    .filter((t) => t.routeTrips > 0)
    .sort((a, b) => b.routeTrips - a.routeTrips || time(b.routeLast) - time(a.routeLast) || a.name.localeCompare(b.name));
  // Next: transporters who list this route as a regular route but have not done it with us yet.
  const listedRoute = rows
    .filter((t) => !t.routeTrips && listed(t))
    .sort((a, b) => b.allTrips - a.allTrips || a.name.localeCompare(b.name));
  const routeBased = new Set([...route, ...listedRoute].map((t) => t.id));
  const frequent = rows
    .filter((t) => !routeBased.has(t.id) && t.allTrips > 0)
    .sort((a, b) => b.allTrips - a.allTrips || time(b.allLast) - time(a.allLast) || a.name.localeCompare(b.name));
  const others = rows
    .filter((t) => !routeBased.has(t.id) && !t.allTrips)
    .sort((a, b) => Number(b.basedInLoadingCity) - Number(a.basedInLoadingCity) || a.name.localeCompare(b.name));

  const picks = [];
  const add = (t, kind, reason) => picks.length < max && picks.push({ id: t.id, name: t.name, whatsapp: t.whatsapp, kind, reason });

  for (const t of route) {
    add(t, 'route', `Did ${plural(t.routeTrips, 'trip')} on this route, last on ${fmtDate(t.routeLast)}`);
  }
  for (const t of listedRoute) {
    add(t, 'route', 'Lists this route under Regular routes');
  }
  // Someone is route-based (did it before, or lists it as a regular route): send only to them.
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
    counts.route && `${counts.route} on this route (did it before or list it as a regular route)`,
    counts.frequent && `${counts.route ? '' : 'nobody did this route before, so '}${counts.frequent} frequent transporter${counts.frequent === 1 ? '' : 's'}`,
    counts.other && `${counts.other} ha${counts.other === 1 ? 's' : 've'} no trips yet`,
  ]
    .filter(Boolean)
    .join(', ');
  return { picks, basis, summary };
}
