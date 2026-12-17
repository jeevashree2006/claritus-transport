/**
 * The page to go back to after signing in: from the route guard (state.from) or the
 * session-expired redirect (?next=). Same-site paths only, never /login. '' when none.
 * A backslash or control character is refused too: browsers read '/\evil.com' as another
 * site, and replaceState throws on it (blank page).
 */
export function returnPath(location) {
  const next = location?.state?.from || new URLSearchParams(location?.search || '').get('next') || '';
  // eslint-disable-next-line no-control-regex -- the control characters are what we are refusing
  if (typeof next !== 'string' || /[\\\x00-\x1f\x7f]/.test(next)) return '';
  return next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/login') ? next : '';
}

