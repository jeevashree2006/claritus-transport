/**
 * Which transporters get the enquiry: ONLY the active ones (with a WhatsApp number) who run this route.
 *
 * A transporter runs the route when any of these is true:
 *  - they did a trip on it with us before, in either direction (loading points of one region, such as the
 *    Bangalore areas, count as the same start);
 *  - their region is the loading point's region and they serve the destination (Transporters page);
 *  - they list the route under "Regular routes".
 * Nobody else is asked, even when no one matches: the requirement then waits with the reason shown.
 * Most trips on the route come first, then the most recent. Every pick carries a reason.
 */

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Spellings of the same place, so "Bangalore" in Regular routes matches a "Bengaluru" requirement.
const PLACE_ALIASES = { bangalore: 'bengaluru', bengalooru: 'bengaluru', madras: 'chennai', pondicherry: 'puducherry', pondy: 'puducherry', trichy: 'tiruchirappalli', coimbatore: 'coimbatore', cbe: 'coimbatore' };
const placeKey = (name) => {
  const k = String(name || '').toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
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

const regionCodes = (region) => String(region || '').toUpperCase().match(/[A-Z]{2,}/g) || [];
/** True when two region texts share a code: "BLR" and "BLR-1/2/3", or "KDR" and "KDR/MVM". */
export const sameRegion = (a, b) => regionCodes(a).some((code) => regionCodes(b).includes(code));

export async function selectTransporters(db, req) {
  const [places] = await db.query('SELECT id, name, region FROM locations WHERE id IN (?, ?)', [req.from_location_id, req.to_location_id]);
  const from = places.find((p) => p.id === req.from_location_id);
  const to = places.find((p) => p.id === req.to_location_id);
  const [withRegion] = await db.query('SELECT id, region FROM locations WHERE region IS NOT NULL');
  const starts = [...new Set([req.from_location_id, ...withRegion.filter((l) => sameRegion(l.region, from?.region)).map((l) => l.id)])];

  const [rows] = await db.query(
    `SELECT t.id, t.name, t.whatsapp, t.region, t.regular_routes,
            COALESCE(rt.trips, 0) AS routeTrips, rt.lastTrip AS routeLast,
            (td.transporter_id IS NOT NULL) AS servesDestination
       FROM transporters t
       LEFT JOIN transporter_destinations td ON td.transporter_id = t.id AND td.location_id = ?
       LEFT JOIN (
         SELECT b.transporter_id, COUNT(*) AS trips, MAX(b.booked_at) AS lastTrip
           FROM requirement_bookings b JOIN requirements r ON r.id = b.requirement_id
          WHERE r.id <> ?
            AND ((r.from_location_id IN (?) AND r.to_location_id = ?) OR (r.from_location_id = ? AND r.to_location_id IN (?)))
          GROUP BY b.transporter_id
       ) rt ON rt.transporter_id = t.id
      WHERE t.is_active = 1 AND t.whatsapp IS NOT NULL AND TRIM(t.whatsapp) <> ''`,
    [req.to_location_id, req.id, starts, req.to_location_id, req.to_location_id, starts]
  );

  const time = (d) => (d ? new Date(d).getTime() : 0);
  const reasonFor = (t) => {
    if (t.routeTrips > 0) return `Did ${plural(t.routeTrips, 'trip')} on this route, last on ${fmtDate(t.routeLast)}`;
    if (t.servesDestination && sameRegion(t.region, from?.region)) return `Loads from ${t.region} and serves this destination`;
    if (listsRoute(t.regular_routes, from?.name, to?.name)) return 'Lists this route under Regular routes';
    return null;
  };

  const picks = rows
    .map((t) => ({ ...t, reason: reasonFor(t) }))
    .filter((t) => t.reason)
    .sort((a, b) => b.routeTrips - a.routeTrips || time(b.routeLast) - time(a.routeLast) || a.name.localeCompare(b.name))
    .map((t) => ({ id: t.id, name: t.name, whatsapp: t.whatsapp, kind: 'route', reason: t.reason }));

  const summary = picks.length
    ? `${plural(picks.length, 'transporter')} on this route`
    : `No active transporter with a WhatsApp number runs ${from?.name || 'this start'} to ${to?.name || 'this destination'}`;
  return { picks, basis: picks.length ? 'route' : 'none', summary };
}
