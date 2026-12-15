import { createClient } from "@/lib/supabase/server";

export type AppRole = "student" | "admin";

/**
 * The only role check in the app layer (ROLE-06). It delegates to the
 * SECURITY DEFINER database helpers is_admin()/is_student(); the role is never
 * read from the JWT, from user metadata, or from request input (ROLE-07).
 *
 * Only call this AFTER requireUser() has confirmed an authenticated user.
 */
export async function requireRole(role: AppRole): Promise<boolean> {
  const supabase = await createClient();
  const fnName = role === "admin" ? "is_admin" : "is_student";
  const { data, error } = await supabase.rpc(fnName);

  if (error) {
    return false;
  }

  return data === true;
}
