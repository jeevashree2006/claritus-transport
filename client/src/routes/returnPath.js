/**
 * The page to go back to after signing in: from the route guard (state.from) or the
 * session-expired redirect (?next=). Same-site paths only, never /login. '' when none.
 */
export function returnPath(location) {
  const next = location?.state?.from || new URLSearchParams(location?.search || '').get('next') || '';
  return next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/login') ? next : '';
}
