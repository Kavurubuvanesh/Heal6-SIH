const LEGAL_ROUTES = new Set(['/privacy', '/terms', '/disclaimer', '/account-deletion'])

export function isLegalRoute(pathname) {
  const clean = (pathname || '').replace(/\/+$/, '') || '/'
  return LEGAL_ROUTES.has(clean)
}
