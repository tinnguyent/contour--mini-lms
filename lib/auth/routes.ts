// Route constants and the single definition of "which pages need a session".
// Kept framework-free so the proxy and the tests can share one decision.

export const LOGIN_PATH = "/auth/login";
export const DASHBOARD_PATH = "/dashboard";
export const ADMIN_PATH = "/admin";

/**
 * Pages that require a logged-in user. Role separation is enforced separately
 * inside each page (requireRole), because the role lives in the database and
 * the proxy should only do the cheap optimistic check (SEC-21).
 *
 * `/api/**` is deliberately NOT protected here: Route Handlers return the
 * API-20 JSON 401 themselves instead of being redirected to a login page.
 */
export function isProtectedPage(pathname: string): boolean {
  return (
    pathname === DASHBOARD_PATH ||
    pathname.startsWith(`${DASHBOARD_PATH}/`) ||
    pathname === ADMIN_PATH ||
    pathname.startsWith(`${ADMIN_PATH}/`)
  );
}
