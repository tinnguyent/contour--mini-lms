# Mini-LMS

A small consultation-booking app for one education provider. Students sign up, book
15-minute-aligned consultation slots, then reschedule, cancel or mark them complete.
Admins get a read-only view of every consultation; nobody else can read across
students.

Built with Next.js 16 (App Router, Cache Components), strict TypeScript, Supabase
(Postgres, Auth, RLS) and Tailwind CSS + shadcn/ui.

Source documents:

- [`docs/SPEC.md`](docs/SPEC.md) — the specification; requirement IDs such as
  `API-20` or `DATA-20` in this README come from it.
- [`docs/TICKETS.md`](docs/TICKETS.md) — the work items, plus the validation
  results recorded for each one.
- [`docs/DECISIONS.md`](docs/DECISIONS.md) — every non-obvious decision with a
  one-line reason.

## Contents

1. [Prerequisites](#prerequisites)
2. [Setup, run and test commands](#setup-run-and-test-commands)
3. [Environment variables](#environment-variables)
4. [Seed accounts (development only)](#seed-accounts-development-only)
5. [Assumptions and justifications](#assumptions-and-justifications)
6. [Implementation and architecture](#implementation-and-architecture)
7. [Extending RBAC](#extending-rbac)
8. [Database schema and migrations](#database-schema-and-migrations)
9. [Security notes and limitations](#security-notes-and-limitations)
10. [What would be improved with more time](#what-would-be-improved-with-more-time)
11. [Production deployment path](#production-deployment-path)

## Prerequisites

- **Node.js 20.9 or newer** (the engine requirement of `next@16`) and npm. The repo
  commits `package-lock.json`, so install with `npm ci`.
- **Docker** (Docker Desktop or an equivalent engine) running locally: the Supabase
  CLI starts Postgres, Auth, PostgREST and friends as containers.
- **Supabase CLI**, used through `npx` so nothing is installed globally. These
  instructions were validated with `supabase` 3.6.0 (`npx supabase --version`).
- **A Playwright browser** for the E2E suite: `npx playwright install chromium`
  (not needed for the unit, service or database tests).
- **No external accounts** (STACK-07): everything below runs locally. A Supabase
  cloud project is only needed for a deployment.

Ports used by the local stack: `3000` (Next.js), `54321` (Supabase API/Auth),
`54322` (Postgres), `54323` (Studio), `54324` (Mailpit).

## Setup, run and test commands

```bash
git clone https://github.com/tinnguyent/contour--mini-lms.git
cd contour--mini-lms

npm ci                      # exact locked dependencies

npx supabase start          # first run pulls images; keep Docker running
npx supabase status         # prints Project URL, Publishable and Secret keys

cp .env.example .env.local  # then fill the three values (see Environment variables)

npx supabase db reset       # applies supabase/migrations/ + loads supabase/seed.sql

npm run dev                 # http://localhost:3000
```

Notes:

- `npx supabase db reset` and `npx supabase test db` target the local stack, so run
  `npx supabase start` first.
- `npm run dev` serves the starter landing page at `/`. The app itself starts at
  `/auth/login` and continues to `/dashboard` (student) or `/admin` (admin).
- `npx supabase status` prints the values in its "Authentication Keys" table
  (**Publishable** and **Secret** rows). Older CLI versions label them `anon` and
  `service_role`; the variable names below are unchanged.

### Commands

| Command | What it runs |
|---|---|
| `npm run dev` | Next.js dev server on port 3000 |
| `npm run build` | Production build (Cache Components enabled) |
| `npm run start` | Serve the production build |
| `npm run lint` | ESLint over the repo (`eslint .`) |
| `npx tsc --noEmit` | TypeScript check; no output on success |
| `npm test` | Vitest: schemas, services, Route Handlers and live integration tests |
| `npx supabase test db` | pgTAP database tests from `supabase/tests/` |
| `npm run test:e2e` | Playwright E2E from `tests/e2e/` |

### Test notes and limitations

- `npm test` runs Vitest (unit, API, service and live service integration);
  `npm run test:e2e` runs Playwright against `npm run dev` and the local Supabase
  stack (Flow 1 also needs the test-only `SUPABASE_SECRET_KEY` from `.env.local` to
  delete the accounts it signs up, including any left by an interrupted run). Run
  `npx supabase db reset` first so the seeded fixtures exist. The database
  assertions in `supabase/tests/` and the Vitest integration tests describe that
  seed state (for example, exactly two students), so run them before
  `npm run test:e2e` or reset again afterwards.
- The live integration tests run only when all three variables from `.env.local` are
  present; without that file they are skipped and the rest of `npm test` still runs.
- Playwright starts its own dev server (see `webServer` in `playwright.config.ts`),
  or reuses one already on port 3000 outside CI, and needs Chromium installed.
- Student pagination interactions (Next/Previous, the `offset` sent to the API, the
  filter-reset to page 1, a failing later page and the empty states) are covered by
  route-mocked Playwright E2E tests in `tests/e2e/student-dashboard.spec.ts`. A live
  multi-page journey is intentionally excluded because it would require adding 21+
  seeded rows (the page size is 20).

## Environment variables

Three variables are required; `.env.example` lists them with placeholders and
`.env.local` holds the real values (git-ignored by `.env*.local`, so no secret is
committed — SEC-03).

| Variable | Used by | Local value | Notes |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | browser + server | "Project URL" from `npx supabase status` (`http://127.0.0.1:54321`) | Public by design. |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | browser + server | "Publishable" from `npx supabase status` | Public by design; row access is decided by RLS, not by the key. |
| `SUPABASE_SECRET_KEY` | tests only | "Secret" from `npx supabase status` | Bypasses RLS. Never prefixed with `NEXT_PUBLIC_`, never imported by `app/`, `components/` or `lib/`, and never used in a request flow (SEC-02). |

```env
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<Publishable>
SUPABASE_SECRET_KEY=<Secret>
```

- The same build runs locally and in production; only the values change (NFR-15).
- Without the two `NEXT_PUBLIC_*` values the Supabase clients cannot be created: the
  proxy skips its session refresh (`lib/supabase/proxy.ts`) and the starter's
  environment warning is shown on `/` (`lib/utils.ts:hasEnvVars`).
- The secret key exists for test setup, verification and cleanup — for example the
  Flow 1 teardown of the student it signs up.

## Seed accounts (development only)

`npx supabase db reset` loads `supabase/seed.sql` with these accounts. **All use the password `Password123!`. They are development data only** — never create these accounts or reuse this password outside a local environment (TEST-04, SEC-23).

| Role | Email | Seed rows |
|---|---|---|
| Admin | `admin@example.com` | none; sees every student's consultations at `/admin` (read-only) |
| Student | `student.a@example.com` | one consultation in each display status (`upcoming`, `past`, `completed`, `cancelled`) |
| Student | `student.b@example.com` | `upcoming` and `past` consultations |

The seeded identities use fixed UUIDs ending in `0001` (Ada Admin), `000a` (Alice
Nguyen) and `000b` (Bob Tran), so tests can refer to them. Seed times are relative to
`now()`, so all four display statuses exist after any reset. The profiles are created
by the same sign-up trigger as a real registration (the admin row is promoted to
`admin` afterwards), while the consultation rows are inserted with the lifecycle
trigger temporarily disabled — the trigger correctly refuses to insert a `past`,
`completed` or `cancelled` row, so the fixture disables it, loads the rows and
re-enables it.

## Assumptions and justifications

- **Display status is derived at read time.** `consultations_with_status` computes
  `display_status` from `status`, `completed_at` and `scheduled_at > now()` in the
  DATA-20 precedence order, so no scheduled job has to keep it correct and a row can
  never report a stale status (DATA-21..23). The trade-off is that the status filter
  runs against a computed column (see "What would be improved with more time").
- **Route Handlers instead of Server Actions.** Consultation operations are HTTP
  endpoints under `app/api/` (STACK-04). One contract serves the browser and the
  tests, failures carry the documented status/code pair, and the whole write surface
  is visible in one folder. Handlers stay thin and the rules live in `lib/services/`,
  so business logic is testable without HTTP (API-04).
- **RLS plus trigger, not either alone.** The browser can call PostgREST directly
  with the public key and a user's JWT (SEC-01), so grants, policies, CHECK
  constraints, the lifecycle trigger and the two RPCs are the authority. The API
  repeats the same rules only so it can return precise codes such as
  `422 SLOT_NOT_ALIGNED` instead of a generic database error (SEC-10, SEC-11).
- **One role per user.** `profiles.role` is a single enum column (ROLE-01) and there
  is no permissions table. A new role receives nothing until a policy grants it,
  because owner access requires `is_student()` rather than "not an admin" (ROLE-08).
- **Stable error codes and one error shape.** Every failure is
  `{ "error": { "code", "message" } }` (API-20) produced by `errorResponse()`, and the
  UI renders messages from `lib/api/error.ts`, never a server or database message
  (API-23). `INTERNAL_ERROR` keeps unexpected failures in the same shape without
  leaking SQL, table or constraint names.
- **Immutable fields.** `student_id`, the name snapshot and `reason` never change
  after creation (CONS-06, A-01). The assignment only asks for reschedule and cancel,
  and snapshots avoid inventing a profile-history story when a student's name
  changes.
- **Email confirmation is disabled locally.** `supabase/config.jsonc` sets
  `auth.email.enable_confirmations = false`, so a new student signs in immediately
  and tests never read mail (AUTH-03). Production must enable it — see "Production
  deployment path".
- **Cancellation instead of deletion.** There is no delete path for consultations
  (DATA-15); a cancelled row stays visible under its filter and cannot be revived
  (CONS-03).
- **Admins are read-only.** The admin page renders no create, edit, cancel or
  complete control (ADM-05), and an admin calling a student endpoint gets `403`
  rather than an empty list (A-04).

## Implementation and architecture

### What is implemented

- Sign-up (email, password, first and last name), login and logout, with no role
  choice in the form (AUTH-02). New accounts are always students (ROLE-02); admins are
  created through seed data or SQL only (ROLE-03).
- Role-based routing: a student lands on `/dashboard` and an admin on `/admin`, and
  each is redirected away from the other's page (AUTH-04, AUTH-06).
- `/dashboard`: booking form with pre-filled, editable names; a table of the
  student's own consultations with a multi-select display-status filter,
  previous/next paging, a complete/uncomplete checkbox, a reschedule editor and
  cancel with a confirmation step.
- `/admin`: the same table across all students — When, Student (name plus the email
  from `profiles`), Reason, Status — read-only, with the status filter and paging.
- Four JSON endpoints with one error shape (below).

### Repository layout

```text
app/
  api/consultations/route.ts          POST + GET  own consultations
  api/consultations/[id]/route.ts     PATCH       reschedule / cancel / complete
  api/admin/consultations/route.ts    GET         all consultations (admin)
  auth/                               sign-up, login and password pages
  dashboard/page.tsx                  student page (role-gated)
  admin/page.tsx                      admin page (role-gated)
  providers.tsx                       TanStack Query + auth-driven navigation
components/                           dashboards, forms, status badge, UI primitives
lib/
  api/                                API types, browser fetch client, error shape
  auth/                               requireUser, requireRole, route constants
  consultations/                      display-status and slot helpers
  schemas/                            Zod schemas shared by the API and the forms
  services/consultations.ts           business rules
  supabase/                           browser/server clients, proxy session refresh
supabase/
  migrations/                         six migrations: schema, RLS, triggers, RPCs
  seed.sql                            development fixtures
  tests/                              pgTAP suites
tests/                                Vitest (api, services, schemas) + Playwright
proxy.ts                              Next.js 16 request proxy (session refresh)
```

### The two request paths to the database

```text
A. Server path (all consultation data)
   Browser --fetch('/api/...')--> Route Handler
     requireUser()  -> supabase.auth.getUser()            (API-02)
     requireRole()  -> is_admin() / is_student() RPC       (ROLE-06, ROLE-07)
     Zod schemas    -> lib/services/consultations.ts
     supabase-js    -> PostgREST / RPC as the signed-in user; RLS applies

B. Direct path (authentication, and anything a user chooses to call)
   Browser --supabase-js--> Supabase Auth + PostgREST
     publishable key + the user's JWT
     grants, RLS, CHECKs, the lifecycle trigger and the RPCs decide the result
```

The app uses path B only for authentication (`lib/supabase/client.ts` in the sign-up,
login and password forms, the logout button and the auth-state subscription).
Consultation reads and writes always take path A. Path B remains open to anyone with
the public key and a JWT, which is why the database — not the API — carries the
business rules.

`proxy.ts` (Next.js 16's replacement for `middleware.ts`) refreshes the Supabase
session on every non-asset request with `getClaims()` (AUTH-07) and redirects
anonymous page requests for `/dashboard` and `/admin` to `/auth/login` (AUTH-05). It
never redirects `/api/**`, so Route Handlers return the API-20 `401` JSON instead of
an HTML redirect.

### Endpoints

| Method and path | Role | Behaviour |
|---|---|---|
| `POST /api/consultations` | student | Checks alignment and future first, then calls the `create_consultation` RPC, which derives `student_id` from `auth.uid()` and reports a slot conflict as a structured `slot_taken` outcome (API-22a). |
| `GET /api/consultations` | student | Own rows from `consultations_with_status`, ordered `scheduled_at ASC, id ASC`, with `limit`/`offset`/`status` (API-30..32). |
| `PATCH /api/consultations/{id}` | student | Exactly one of `{ scheduledAt }`, `{ status: "cancelled" }`, `{ completed: boolean }` (API-10); `404` for an unknown or foreign id, `409` for a transition the current display status does not allow. |
| `GET /api/admin/consultations` | admin | All rows with the owner embedded in the same query (`student:profiles!consultations_student_id_fkey(id, email)`, ADM-03). |

Request bodies are validated with strict Zod objects, so unknown fields — including
`studentId`, `status`, `completedAt`, `createdAt` and `updatedAt` — are `400`. A path
id that is not a well-formed UUID is `404`. Timestamps must be ISO 8601 with an
explicit timezone; they are stored in UTC and displayed in the browser's time zone
(CONS-07).

### Client data flow and caching

- Server Components authenticate (`requireUser`, `requireRole`) and pass only the user
  id/email and the student's profile names to the client components. Consultation
  rows are fetched in the browser through the endpoints above, so they never enter a
  server cache or the RSC payload.
- TanStack Query holds server state; React state holds only the filter and the paging
  offset. Query keys include the authenticated user id (`["consultations", userId,
  statuses, offset]` and the separate `["admin-consultations", ...]` namespace),
  mutations invalidate the list, and a `401` performs a hard navigation to
  `/auth/login`, which discards the cache.
- Cache Components is enabled in `next.config.ts`. Pages are partial prerenders whose
  authenticated parts stream inside `<Suspense>`, and Route Handlers read cookies, so
  they run at request time. No authenticated data is cached across users (NFR-06).

## Extending RBAC

Today there are exactly two roles, the enum values `student` and `admin`
(ROLE-01). Adding a third one takes these steps; nothing is inherited
automatically.

1. **Migration: add the enum value.** `alter type public.user_role add value
   '<new_role>';` in a new file under `supabase/migrations/`. Existing values and rows
   are untouched.
2. **Migration: grant access explicitly.** A new role starts with no consultation
   access at all, because the owner branches of both SELECT policies and both write
   policies require `is_student()` (ROLE-08). Add the policies that the new role
   should have — until then its users read and write nothing.
3. **Migration: add the role helper** next to `is_admin()` and `is_student()`:
   `SECURITY DEFINER`, `STABLE`, `set search_path = ''`, schema-qualified names, with
   `REVOKE ... FROM public, anon` and `GRANT ... TO authenticated` (SEC-09a).
4. **App layer:** extend `AppRole` and the RPC mapping in `lib/auth/require-role.ts`,
   add a route constant in `lib/auth/routes.ts` plus the page in `isProtectedPage()` /
   the proxy if it needs one, and call `requireRole("<new_role>")` in that page or
   handler. Student/admin routes and policies stay as they are.
5. **Tests:** one pgTAP case for the database outcome (what the role can read or write
   through PostgREST directly) and one Vitest case for the page/API guard.
6. **Record the decision** in `docs/DECISIONS.md`.

Move from the single `profiles.role` column to a `user_roles` table (with a
permissions table) when at least one of these becomes true: a user needs more than one
role at a time, roles need per-role permissions rather than per-policy grants, or role
assignments must be made and audited at runtime by an admin. In that case
`is_admin()`/`is_student()` read the join table, the policies keep their shape,
`requireRole()` keeps calling the helpers, and `profiles.role` is either dropped or
kept as a cached primary role.

**Known trade-off:** roles are an enum in the schema, so adding or changing one
requires a migration and a deploy. It cannot be done from an admin UI.

## Database schema and migrations

Everything below lives in the `public` schema and is created by
`supabase/migrations/` — nothing is configured only in Studio (SEC-04a).

| Object | Purpose |
|---|---|
| `user_role` (`student`, `admin`), `consultation_status` (`scheduled`, `cancelled`) | Enum types for the role and the stored status |
| `profiles` | `id` → `auth.users(id) ON DELETE CASCADE`, `email`, `first_name`/`last_name` (`btrim` 1–100), `role` default `student`, `created_at` |
| `consultations` | `id`, `student_id` → `profiles`, name snapshot, `reason` (`btrim` 1–500), `scheduled_at` with the 15-minute CHECK, `status`, `completed_at`, `created_at`, `updated_at` |
| `consultations_student_scheduled_at_unique` | Partial unique index on `(student_id, scheduled_at) WHERE status = 'scheduled'`; the slot-conflict arbiter (DATA-11, API-22a) |
| `consultations_student_scheduled_at_idx`, `consultations_scheduled_at_idx` | Indexes for the list queries and policies (DATA-13, NFR-02) |
| `consultations_with_status` | Plain view with `security_invoker = true` that adds the derived `display_status` (DATA-20..23) |
| `is_admin()`, `is_student()` | `SECURITY DEFINER`, `STABLE`, empty `search_path`; the only role source in the database (ROLE-06) |
| `enforce_consultation_rules()` + `consultations_lifecycle` trigger | `BEFORE INSERT OR UPDATE` rules: database-controlled timestamps, immutable fields, allowed transitions (custom SQLSTATEs `CL001` and `CL002`, SEC-10) |
| `handle_new_user()` + `on_auth_user_created` trigger | Sign-up: creates the profile, copies the email, forces `role = 'student'` (DATA-01..04) |
| `create_consultation(...)`, `reschedule_consultation(...)` | `SECURITY INVOKER` RPCs with empty `search_path` that turn the slot unique violation into a structured outcome, so the API never parses error text (API-22a) |

Privileges follow SEC-04b: `anon` has no access; `authenticated` has `SELECT` on
`profiles` and the view, `SELECT`/`INSERT`/`UPDATE` on `consultations`, and `EXECUTE`
on the two role helpers, with no profile writes and no consultation deletes. The only
extra grants are for `service_role`, used by tests.

| Migration | Adds |
|---|---|
| `20261214000001_schema.sql` | Enums, tables, CHECK constraints, indexes, the view, RLS enablement and base grants |
| `20261214000002_rls_and_lifecycle.sql` | `is_admin()`/`is_student()`, the RLS policies and the lifecycle trigger |
| `20261214000003_signup_trigger.sql` | `handle_new_user()` and the `on_auth_user_created` trigger |
| `20261215000004_owner_select_requires_student.sql` | Recreates both SELECT policies so the owner branch requires `is_student()` (ROLE-08) |
| `20261215000005_create_consultation_rpc.sql` | `create_consultation` |
| `20261215000006_reschedule_consultation_rpc.sql` | `reschedule_consultation` |

An applied migration is never edited; a schema change is a new file. `supabase/seed.sql`
is separate from the migrations and runs only on `npx supabase db reset`.

`lib/database.types.ts` is generated from the database and never hand-edited
(NFR-11). After changing the schema, with the local stack running:

```bash
npx supabase gen types typescript > lib/database.types.ts
```

## Security notes and limitations

- **Trust model.** The browser is untrusted: anyone can call Supabase directly with
  the public URL and their own JWT (SEC-01). Access and business rules therefore live
  in the database — grants, RLS policies, CHECK constraints, triggers and RPCs — and
  are repeated in the API only to choose the right HTTP status and error code.
- **Where each rule is enforced:**

  | Layer | Enforces |
  |---|---|
  | `proxy.ts` | Session refresh and the anonymous-page redirect (AUTH-05, AUTH-07) |
  | Route Handler | Authentication with `getUser()`, role via `is_admin()`/`is_student()`, body and query validation (API-02, API-05, SEC-20) |
  | `lib/services/` | Time rules and lifecycle transitions, so the specific codes can be returned (SEC-11) |
  | Database | Grants, RLS, CHECK constraints, the lifecycle trigger and the two RPCs — the final authority (SEC-04..SEC-10) |

- **Secrets.** The app never uses a service-role key (SEC-02). The secret key exists
  for local tests only, is never exposed to the browser and is never committed
  (SEC-03).
- **Roles are never taken from the client.** The sign-up trigger hard-codes
  `role = 'student'` regardless of metadata (DATA-01, ROLE-02), and `requireRole()`
  asks the database instead of reading a JWT claim or `user_metadata` (ROLE-07).
- **RLS policies are versioned in migrations, like any other schema change**
  (SEC-04a). There are no Studio-only policies, grants or triggers: a policy change is
  a reviewed SQL file, a pgTAP assertion and a deploy.
- **Error hygiene.** Errors follow the single API-20 shape built by one helper and
  contain no SQL, table, constraint or stack details (API-23); the UI renders its own
  message per code and never a server message.
- **Rendering.** User-supplied text is escaped by React and
  `dangerouslySetInnerHTML` is not used anywhere (SEC-22).
- **CSRF.** Write endpoints require `Content-Type: application/json`, which blocks a
  cross-site HTML form post to these cookie-authenticated routes. That is a safeguard,
  not complete CSRF protection.
- **Production gaps, intentionally not built here (SEC-23):** rate limiting, CAPTCHA,
  a Content Security Policy, mandatory email confirmation (disabled locally, AUTH-03)
  and an admin audit log.
- **Out of scope by design (SPEC 1.2):** admin writes, user administration, profile
  editing, account deletion, notifications and realtime.

## What would be improved with more time

These are the items in SPEC NFR-05, each with the reason it matters:

- **Keyset pagination** instead of `offset`, which slows down with the page number and
  can repeat or skip rows when data changes between page loads.
- **Translating status filters into conditions on stored columns** (`status`,
  `completed_at`, `scheduled_at`) instead of filtering the view's computed
  `display_status`, which cannot use a plain index on a large table.
- **Rate limiting** for the auth and write endpoints (also a SEC-23 gap).
- **Partitioning or archiving by `scheduled_at`**, because old consultations are
  rarely read but grow without bound.
- **A read replica for admin queries**, so the all-students list cannot compete with
  student writes.
- **The role as a JWT custom claim** instead of a `profiles` lookup per request, once
  the RLS helpers dominate query cost. (Today `is_admin()` and `is_student()` are
  called as `(select ...)` initplans, which already caches each evaluation per
  statement.)
- **A `user_roles` table** if a user ever needs more than one role — see "Extending
  RBAC".

Beyond scalability: CAPTCHA, a CSP, email confirmation in production and an admin
audit log (SEC-23), plus profile editing and notification emails, which SPEC 1.2 puts
out of scope.

## Production deployment path

Nothing here deploys itself: the repo has no Dockerfile, CI pipeline or hosting
configuration, because SPEC 1.2 puts production infrastructure out of scope. The
intended path is:

1. **Hosting.** The Next.js app on a Node-capable host (Vercel fits Next.js 16 with
   Cache Components); Postgres, Auth and the Data API on a Supabase cloud project. No
   app code changes are needed — the same build runs in both environments (NFR-15).
2. **Environment variables.** Set `NEXT_PUBLIC_SUPABASE_URL` and
   `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` for the production project in the host's
   settings. `SUPABASE_SECRET_KEY` is not needed there: it exists for the local test
   suites and must never reach the app.
3. **Migrations.** Apply `supabase/migrations/` with the CLI:

   ```bash
   npx supabase link --project-ref <project-ref>
   npx supabase db push
   ```

   Never run `supabase/seed.sql` (development fixtures, including a shared password)
   outside a local database. A release job would run `npx supabase db push` before
   deploying the app; that job is not included in this repository. Because sign-up
   always creates students (ROLE-02), a production admin is created with SQL, for
   example `update public.profiles set role = 'admin' where email = '<address>';`
   (ROLE-03).
4. **Auth settings configured outside migrations** (Supabase dashboard or Management
   API — they are project settings, not schema):
   - Email confirmation enabled, SMTP configured, and the app's `/auth/confirm` route
     allowed as a redirect URL (the route already verifies the token).
   - Site URL and the redirect allow-list for the production domain.
   - Rate limits on sign-up, sign-in and password recovery, and CAPTCHA.
   - The password policy and, if wanted, a shorter JWT expiry.
5. **Before going live**, close the SEC-23 gaps listed under "Security notes and
   limitations": rate limiting, CAPTCHA, CSP, email confirmation and an admin audit
   log.

---

Built from the [Next.js + Supabase `with-supabase` starter](https://github.com/vercel/next.js/tree/canary/examples/with-supabase).
Its landing page and tutorial components are still served at `/`.

