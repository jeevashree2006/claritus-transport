/**
 * Highlights for the Success rate page, from the same real records as the table.
 *   top      – most trips won; ties go to the better reply rate, fewer late reports, fewer damage claims,
 *              then the faster reply. Needs at least one trip won.
 *   fastest  – shortest average reply time (needs at least one quote).
 *   replies  – highest reply rate (needs at least one enquiry); ties go to more enquiries.
 * Deactivated transporters are left out.
 */
const ratio = (part, whole) => (whole ? part / whole : 0);
const num = (v, fallback) => (v === null || v === undefined ? fallback : Number(v));

export function pickHighlights(transporters = []) {
  const live = transporters.filter((t) => t.participation?.key !== 'deactivated');

  const top =
    [...live]
      .filter((t) => t.tripsWon > 0)
      .sort(
        (a, b) =>
          b.tripsWon - a.tripsWon ||
          num(b.replyRate, -1) - num(a.replyRate, -1) ||
          ratio(a.lateReporting, a.reportingDue) - ratio(b.lateReporting, b.reportingDue) ||
          ratio(a.damageClaims, a.delivered) - ratio(b.damageClaims, b.delivered) ||
          num(a.avgReplyHours, Infinity) - num(b.avgReplyHours, Infinity)
      )[0] || null;

  const fastest =
    [...live]
      .filter((t) => t.quotes > 0 && t.avgReplyHours !== null && t.avgReplyHours !== undefined)
      .sort((a, b) => a.avgReplyHours - b.avgReplyHours || b.quotes - a.quotes)[0] || null;

  const replies =
    [...live]
      .filter((t) => t.enquiries > 0 && t.replyRate !== null && t.replyRate !== undefined)
      .sort((a, b) => b.replyRate - a.replyRate || b.enquiries - a.enquiries)[0] || null;

  return { top, fastest, replies };
}
