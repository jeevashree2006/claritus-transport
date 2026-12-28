/**
 * Which transporters get the enquiry: only those for this loading point -> destination.
 *
 *  - From a loading point (it has a region): the active transporters of that region who serve the destination.
 *  - From any other place: those who did this route before (most trips, then the most recent), serve the
 *    destination or list the route under "Regular routes".
 *
 * Nobody else is added. Only transporters with a WhatsApp number. Every pick carries a reason.
 */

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

async function selectByRegion(db, req, region) {
  const [rows] = await db.query(
    `SELECT t.id, t.name, t.whatsapp, COALESCE(rt.trips, 0) AS routeTrips
       FROM transporters t
       JOIN transporter_destinations td ON td.transporter_id = t.id AND td.location_id = ?
       LEFT JOIN (SELECT b.transporter_id, COUNT(*) AS trips FROM requirement_bookings b JOIN requirements r ON r.id = b.requirement_id
                   WHERE r.id <> ? AND r.from_location_id = ? AND r.to_location_id = ? GROUP BY b.transporter_id) rt ON rt.transporter_id = t.id
      WHERE t.is_active = 1 AND t.whatsapp IS NOT NULL AND TRIM(t.whatsapp) <> '' AND LOWER(TRIM(t.region)) = LOWER(TRIM(?))
      ORDER BY routeTrips DESC, t.name`,
    [req.to_location_id, req.id, req.from_location_id, req.to_location_id, region]
  );
  const picks = rows.map((t) => ({ id: t.id, name: t.name, whatsapp: t.whatsapp, kind: 'route', reason: `Serves ${region} to this destination` }));
  const summary = picks.length ? `${plural(picks.length, 'transporter')} for this route` : `No active ${region} transporter serves this destination`;
  return { picks, basis: picks.length ? 'route' : 'none', summary };
}

export async function selectTransporters(db, req) {
  const [[loading]] = await db.query('SELECT region FROM locations WHERE id = ?', [req.from_location_id]);
  if (loading?.region) return selectByRegion(db, req, loading.region);

  const [rows] = await db.query(
    `SELECT t.id, t.name, t.whatsapp, t.regular_routes, lf.name AS fromName, lt.name AS toName,
            COALESCE(rt.trips, 0) AS routeTrips, rt.lastTrip AS routeLast,
            (td.transporter_id IS NOT NULL) AS servesDestination
       FROM transporters t
       JOIN locations lf ON lf.id = ?
       JOIN locations lt ON lt.id = ?
       LEFT JOIN transporter_destinations td ON td.transporter_id = t.id AND td.location_id = lt.id
       LEFT JOIN (
         SELECT b.transporter_id, COUNT(*) AS trips, MAX(b.booked_at) AS lastTrip
           FROM requirement_bookings b JOIN requirements r ON r.id = b.requirement_id
          WHERE r.id <> ?
            AND ((r.from_location_id = ? AND r.to_location_id = ?) OR (r.from_location_id = ? AND r.to_location_id = ?))
          GROUP BY b.transporter_id
       ) rt ON rt.transporter_id = t.id
      WHERE t.is_active = 1 AND t.whatsapp IS NOT NULL AND TRIM(t.whatsapp) <> ''
      ORDER BY t.name`,
    [req.from_location_id, req.to_location_id, req.id, req.from_location_id, req.to_location_id, req.to_location_id, req.from_location_id]
  );

  const time = (d) => (d ? new Date(d).getTime() : 0);
  const onRoute = (t) => t.routeTrips > 0 || Boolean(t.servesDestination) || listsRoute(t.regular_routes, t.fromName, t.toName);
  const reasonFor = (t) => {
    if (t.routeTrips > 0) return `Did ${plural(t.routeTrips, 'trip')} on this route, last on ${fmtDate(t.routeLast)}`;
    if (t.servesDestination) return 'Serves this destination';
    return 'Lists this route under Regular routes';
  };

  const picks = rows
    .filter(onRoute)
    .sort((a, b) => b.routeTrips - a.routeTrips || time(b.routeLast) - time(a.routeLast) || a.name.localeCompare(b.name))
    .map((t) => ({ id: t.id, name: t.name, whatsapp: t.whatsapp, kind: 'route', reason: reasonFor(t) }));

  const summary = picks.length ? `${plural(picks.length, 'transporter')} for this route` : 'No active transporter serves this route';
  return { picks, basis: picks.length ? 'route' : 'none', summary };
}
