import { createClient } from "@/lib/supabase/server";

/**
 * Returns the authenticated user, or null when there is no valid session.
 *
 * Uses supabase.auth.getUser(), which validates the token against the Auth
 * server (API-02). Never getSession() or getClaims(): those do not prove the
 * session is still valid, so they must not drive authorization.
 *
 * Callers decide the reaction: pages redirect() to /auth/login, Route
 * Handlers return the API-20 401 JSON.
 */
export async function requireUser() {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();

  if (error) {
    return null;
  }

  return data.user ?? null;
}
