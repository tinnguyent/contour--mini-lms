# Security rules (never break these)
- The browser is untrusted: users can call PostgREST directly. Rules live in the database (RLS, grants, constraints, triggers) AND in the API.
- No service role key in app code. Tests may use it for setup and verification only.
- Authenticate with `getUser()`, never `getSession()`.
- Never read roles from `user_metadata`. Role checks only via `public.is_admin()`, `public.is_student()` and `requireRole()`.
- Never take `student_id` from request input.
- Every DB object change is a new migration. Never edit an applied migration once committed. No Studio-only changes.
- Views: `security_invoker = true`. `SECURITY DEFINER` functions: `set search_path = ''`, schema-qualified names, explicit revoke/grant.
- Do not disable or loosen RLS, grants, triggers or tests to make something pass.
- No `dangerouslySetInnerHTML`. No internal details in error messages. No secrets in git.

## Ask before editing
`supabase/migrations/`, `supabase/seed.sql`, `proxy.ts`, `lib/supabase/`, `lib/auth/`, `app/api/`.
