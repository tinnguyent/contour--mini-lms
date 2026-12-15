# Mini-LMS

A small consultation-booking app for Contour Education. Students sign up, book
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
- [`docs/AI_WORKFLOW.md`](docs/AI_WORKFLOW.md) — how the work was done with AI
  assistance, and which parts a human reviewed and approved.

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
- **Git is optional.** It is only needed if you choose to clone the repository instead
  of using the submitted source archive.

Ports used by the local stack: `3000` (Next.js), `54321` (Supabase API/Auth),
`54322` (Postgres), `54323` (Studio), `54324` (Mailpit).

## Setup, run and test commands

The primary way to run this project is the **submitted source archive**: extract it, open
a terminal in the extracted directory, and follow the steps below. Cloning the Git
repository is an equivalent alternative. Both paths converge on the same dependency
installation, Supabase setup, environment configuration, database initialization and
test commands.

### 1. Get the project

**From the submitted ZIP archive (primary)**

```bash
unzip <submitted-archive>.zip   # extract it, or use your file manager
cd <extracted-project-directory>
```

**From Git (alternative)**

```bash
git clone https://github.com/tinnguyent/contour--mini-lms.git
cd contour--mini-lms
```

### 2. Install, initialize and run (both paths)

```bash
npm ci                      # exact locked dependencies

npx supabase start          # first run pulls images; keep Docker running
npx supabase status         # prints Project URL, Publishable and Secret keys

cp .env.example .env.local  # then fill the three values (see Environment variables)

npx supabase db reset       # applies supabase/migrations/ + loads supabase/seed.sql

npm run dev                 # http://localhost:3000
```

### 3. Test (both paths)

```bash
npx tsc --noEmit
npm run lint
npm test
npx supabase test db
npm run build
npm run test:e2e
```

Notes:

- `npx supabase db reset` and `npx supabase test db` target the local stack, so run
  `npx supabase start` first.
- `npm run dev` serves the public landing page at `/`. The app itself starts at
  `/auth/login` and continues to `/dashboard` (student) or `/admin` (admin).
- `npx supabase status` prints the values in its "Authentication Keys" table
  (**Publishable** and **Secret** rows). Older CLI versions label them `anon` and
  `service_role`; the variable names below are unchanged.
- Reset the database before `npm run test:e2e` and reset it again afterwards; the seed
  state is what the database and integration tests assert (see the test notes below).

### Archive contents

A submission archive should contain:

- the application source and config: `app/`, `components/`, `lib/`, `proxy.ts`,
  `next.config.ts`, `tsconfig.json`, `package.json`, `package-lock.json`,
  `eslint.config.mjs`, `postcss.config.mjs`, `tailwind.config.ts`, `components.json`,
  `vitest.config.ts`, `playwright.config.ts`, `.gitignore`;
- `supabase/config.jsonc`, `supabase/.gitignore`, `supabase/migrations/`,
  `supabase/seed.sql` (seed data) and `supabase/tests/`;
- `tests/`, `docs/` (spec, tickets, decisions, AI workflow), `README.md` and
  `.env.example`;
- the AI-assistant rules the work followed: `.clinerules/` and `AGENTS.md`.

It should exclude:

- `.env.local` (local secrets — `.env.example` carries the placeholders instead);
- `node_modules/` and `.next/` (recreated by `npm ci` and the build);
- local Supabase CLI state: `supabase/.temp/`;
- generated files: `next-env.d.ts`, `tsconfig.tsbuildinfo`, `playwright-report/`,
  `test-results/`;
- OS metadata such as `.DS_Store`.

Built with Git, the archive contains exactly the tracked files, so the exclusions above
happen automatically:

```bash
git archive --format=zip --prefix=contour-mini-lms/ -o contour-mini-lms.zip HEAD
```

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
| `npm run test:e2e` | Playwright E2E from `tests/e2e/` (see the known E2E limitation below) |

### Test notes and limitations

- `npm test` runs Vitest (unit, API, service and live service integration);
  `npm run test:e2e` runs Playwright against `npm run dev` and the local Supabase
  stack (Flow 1 also needs the test-only `SUPABASE_SECRET_KEY` from `.env.local` to
  delete the accounts it signs up, including any left by an interrupted run). Run
  `npx supabase db reset` first so the seeded fixtures exist. The database assertions
  in `supabase/tests/` and the Vitest integration tests describe that seed state (for
  example, exactly two students), so run them before the E2E suite or reset again
  afterwards.
- The live integration tests run only when all three variables from `.env.local` are
  present; without that file they are skipped and the rest of `npm test` still runs.
- Playwright starts its own dev server (see `webServer` in `playwright.config.ts`),
  or reuses one already on port 3000 outside CI, and needs Chromium installed.
- **Known E2E limitation (pre-existing, not fixed by T13).** On this machine the suite
  is intermittently red in the Playwright test "lands an admin on /admin and keeps them
  out of /dashboard" (`tests/e2e/admin.spec.ts`): its
  `getByRole("heading", { name: "All consultations" })` assertion uses Playwright's 5 s
  expectation timeout. `admin.spec.ts` is serial, so the nine tests after it are then
  reported as "did not run". Observed on a freshly reset stack: with Playwright's default
  five workers the run failed in every attempt (32 passed, 1 failed, 9 not run); with
  `--workers=2` it passed 42/42 twice **and failed the same assertion twice**, so
  reducing workers does not reliably resolve it. The spec passes 12/12 when run alone.
  The identical failure reproduces on `main` (`8851365`) without any T13 change, so it is
  pre-existing and not caused by this work; its root cause has not been established. The
  observed failure is consistent with a first-render timing issue (the 5 s expectation
  expiring while a cold `next dev` compiles routes), but that has not been conclusively
  verified, so a product defect cannot be ruled out. No test, Playwright configuration or
  application code was changed to hide it — see `docs/TICKETS.md` for the recorded runs.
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
  proxy skips its session refresh (`lib/supabase/proxy.ts`) and the environment-warning
  component is shown on `/` (`lib/utils.ts:hasEnvVars`).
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
  `display_status` from `status`, `completed_at` and `scheduled_at > now()`, so no
  scheduled job has to keep a stored value correct and a row can never report a stale
  status (DATA-20..23). The rationale and the trade-offs are below.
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

### Derived display status: computed at read time, not stored

`display_status` is not a column. The view `consultations_with_status` derives it from
the stored columns in the DATA-20 precedence order:

| Order | `display_status` | Condition on stored columns |
|---|---|---|
| 1 | `cancelled` | `status = 'cancelled'` |
| 2 | `completed` | `completed_at IS NOT NULL` |
| 3 | `upcoming` | `scheduled_at > now()` |
| 4 | `past` | otherwise |

**Why derive it instead of persisting it**

- `upcoming` is a function of the clock, not of an event. Persisting it would need a
  scheduled background job that finds consultations whose start time has passed and
  flips them to `past`.
- That job becomes a second source of truth with its own concerns: scheduling, retries,
  failure recovery, idempotency and clock skew. The specification already keeps
  time-dependent rules out of `CHECK` constraints for the same reason (DATA-14).
- A persisted status is stale between two job runs, so the UI could show `upcoming` for
  a consultation that has already started, or the reverse after a clock change.
- Deriving at read time makes every response reflect the database clock at query time
  and needs no reconciliation step at all (DATA-23). `now()` also stays the single
  definition of "past" for the API, the trigger and the view.
- The view is a plain view with `security_invoker = true` (DATA-21, DATA-22). It adds a
  column; it does not widen access, and the caller's RLS policies on `consultations`
  still decide which rows are visible.

**Trade-offs, stated plainly**

- The value is evaluated per row on every read: a `CASE` over `status`, `completed_at`
  and `now()` instead of a stored column lookup.
- The status filter (`?status=upcoming,past`) therefore runs against a computed
  expression, so it cannot use a plain index on a stored column; on a large table that
  filter becomes the expensive part of the list query.
- A computed value cannot be indexed directly.
- If the data set grows to where that matters, the filter can be translated into
  predicates on stored columns (`status`, `completed_at`, `scheduled_at`) with the same
  semantics and a different plan, measured against realistic volumes (NFR-05).

**Why this is appropriate for the MVP** — consultations are created, rescheduled,
cancelled and completed only through the API, the list is paginated, and the MVP has no
scheduler or worker infrastructure to maintain a stored copy. This is a deliberate
trade for correctness with less moving machinery, not a claim that a derived status is
always better: a read-heavy reporting workload, or a table large enough that the
status filter dominates query time, would justify the stored-column predicates above.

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

```mermaid
flowchart TB
  subgraph Browser["Browser — untrusted"]
    UI["React UI<br/>auth pages · /dashboard · /admin"]
  end

  subgraph App["Next.js 16 App Router — trusted server code"]
    Proxy["proxy.ts<br/>session refresh · page redirects"]
    Pages["Server Components<br/>requireUser() · requireRole()"]
    Routes["Route Handlers<br/>/api/consultations<br/>/api/consultations/{id}<br/>/api/admin/consultations"]
  end

  subgraph Supabase["Supabase"]
    Auth["Auth<br/>email + password sessions"]
    PostgREST["PostgREST<br/>Data API for tables and views"]
    RPCs["SQL functions<br/>create_consultation · reschedule_consultation"]
    subgraph PG["PostgreSQL"]
      Tables["Tables<br/>profiles · consultations"]
      View["View consultations_with_status<br/>security_invoker = true"]
      Rules["RLS policies · grants · CHECK constraints<br/>lifecycle trigger · is_admin() / is_student()"]
    end
  end

  UI -- "path B: publishable key + user JWT" --> PostgREST
  UI -- "sign up · sign in · sign out" --> Auth
  UI -- "path A: fetch() with the session cookie" --> Proxy
  Proxy --> Pages
  Proxy --> Routes
  Pages -- "supabase-js (server, cookies)" --> PostgREST
  Routes -- "supabase-js (server, cookies)" --> PostgREST
  Routes -- "RPC" --> RPCs
  PostgREST --> Tables
  PostgREST --> View
  RPCs --> Tables
  Rules -- "guards reads and writes" --> Tables
  Rules -- "applies to the base table" --> View
```

- **Path A — server (all consultation data).** The browser calls a Route Handler with
  its session cookie. The handler authenticates with `requireUser()` (`getUser()`),
  authorises with `requireRole()` (`is_admin()`/`is_student()`), validates with Zod,
  runs the rule in `lib/services/`, and then calls PostgREST or a SQL function as the
  signed-in user, so RLS applies to every statement.
- **Path B — direct.** The browser can call Supabase itself with the publishable key and
  the user's JWT. The app uses this path only for authentication
  (`lib/supabase/client.ts` in the sign-up, login and password forms, the logout button
  and the auth-state subscription); consultation reads and writes always take path A.
  Path B stays available to any user, which is why the database — not the API — carries
  the business rules.
- **The trust boundary is the browser.** Both paths start with the same public
  credentials, so the policies, constraints, trigger and functions guard them equally;
  the API layer adds precise error codes, not the security model (SEC-01).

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

### Entity relationships

```mermaid
erDiagram
  AUTH_USERS ||--|| PROFILES : "one profile per user"
  PROFILES ||--o{ CONSULTATIONS : "owns"

  AUTH_USERS {
    uuid id PK "managed by Supabase Auth"
  }
  PROFILES {
    uuid id PK "references auth.users(id), ON DELETE CASCADE"
    text email
    text first_name "btrim length 1-100"
    text last_name "btrim length 1-100"
    user_role role "default student"
    timestamptz created_at
  }
  CONSULTATIONS {
    uuid id PK "gen_random_uuid()"
    uuid student_id FK "references profiles(id), no cascade"
    text first_name "snapshot"
    text last_name "snapshot"
    text reason "btrim length 1-500"
    timestamptz scheduled_at "15-minute aligned, stored in UTC"
    consultation_status status "default scheduled"
    timestamptz completed_at "nullable, database-controlled"
    timestamptz created_at
    timestamptz updated_at
  }
```

`auth.users` is Supabase-managed, so only its key column is shown. The enums behind the
two typed columns are `user_role` (`student`, `admin`) and `consultation_status`
(`scheduled`, `cancelled`). Indexes, policies, grants, triggers and functions are listed
in the object table below rather than in the diagram: they constrain the data, they are
not entities.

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

Three things are kept deliberately separate here: what is **implemented** (see
[What is implemented](#what-is-implemented)), what is a **known limitation** of the
MVP, and what would be an **improvement under a stated condition**. The last two are
not bugs.

### Known limitations (accepted for this MVP)

| Limitation | Why it is acceptable now | Where it is explained |
|---|---|---|
| The status filter runs on the computed `display_status`, so it is not index-backed. | The table is small, the list is paginated, and every filter value is bounded (API-30..32). | [Derived display status](#derived-display-status-computed-at-read-time-not-stored) |
| Paging uses `offset`, which costs more at depth and can repeat or skip rows when data changes between page loads. | Each student has only a handful of consultations, so deep offsets are unlikely in practice. | API-30..31 |
| The live multi-page journey is covered by route-mocked E2E, not a real second page. | A real page 2 needs 21+ seeded rows (page size 20), which would make every other suite depend on a large fixture. | Test notes above |
| The Playwright E2E suite is intermittently red on this machine in the admin-routing test's `getByRole("heading", { name: "All consultations" })` assertion (5 s expectation); the failure is consistent with a first-render timing issue, but the root cause is not established, and fewer workers do not reliably fix it. | Pre-existing: the identical failure reproduces on `main` (`8851365`) with no T13 changes; no assertion was weakened and the spec passes 12/12 when run alone. | Test notes above |
| CSRF protection is the `Content-Type: application/json` guard only. | Writes are cookie-authenticated and always validated; a token scheme needs a decision about where to store it. | API-23 note, SEC-23 |
| No CI pipeline, Dockerfile or hosting configuration is committed. | SPEC 1.2 puts production infrastructure out of scope; the deployment path is documented instead. | [Production deployment path](#production-deployment-path) |
| No admin write path, user administration, profile editing or notifications. | Explicitly out of scope (SPEC 1.2), not missing features. | Security notes |

### Conditional future improvements

Each item below is worth doing only when its condition is met (NFR-05):

| Improvement | Adopt when |
|---|---|
| Translate the status filter into predicates on stored columns (`status`, `completed_at`, `scheduled_at`), keeping the same display-status semantics. | The consultations table is large enough that filtering on the computed column dominates list latency — measure with realistic volumes first. |
| Keyset pagination instead of `offset`. | Users page deep into the list, or `offset` scans become visible in query timings. |
| Partitioning or archiving by `scheduled_at`. | Old consultations stop being read but keep growing the table. |
| A read replica for admin queries. | The all-students list starts competing with student writes. |
| The role as a JWT custom claim instead of a `profiles` lookup per request. | The RLS helpers dominate query cost. Today `is_admin()`/`is_student()` run as `(select ...)` initplans, so each evaluation is already cached per statement. |
| A `user_roles` table plus a permissions model. | A user needs more than one role, roles need per-role permissions, or assignments must be managed at runtime — see [Extending RBAC](#extending-rbac). |
| A deterministic E2E suite: a longer first-render expectation for the admin page, or a pre-warmed dev server. | The suite is expected to gate CI or a release. This is a deliberate test/config change with its own decision record, not something a documentation ticket should hide. |
| Rate limiting, CAPTCHA, a Content Security Policy, mandatory email confirmation and an admin audit log. | Before the app is exposed to real users (SEC-23); details are in the security notes and the deployment path. |

### CI/CD automation (not implemented)

The repository has no pipeline: every check in this README is run locally, and the
deployment steps below are manual. A pipeline becomes worthwhile once the project is
maintained beyond the take-home.

- **CI** — one GitHub Actions workflow on pull requests running `npx tsc --noEmit`,
  `npm run lint`, `npm test` (Vitest unit/API/integration), `npx supabase test db` and
  `npm run build`. Before the live integration tests and the pgTAP suite it must
  provision and start the local Supabase stack (`npx supabase start`), read the generated
  credentials with `npx supabase status -o env` (it prints `API_URL`, `PUBLISHABLE_KEY`
  and `SECRET_KEY`), and export them as `NEXT_PUBLIC_SUPABASE_URL`,
  `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_SECRET_KEY`, because those tests
  need the stack's Postgres and Auth. The Playwright suite (`npm run test:e2e`) should
  become a required check only after the intermittent admin-routing failure above is
  resolved; a flaky required job blocks unrelated work and trains people to ignore red
  builds.
- **CD** — deploy `main` after a merge, with a staging environment ahead of production,
  per-environment secrets and variables (the two `NEXT_PUBLIC_*` values per Supabase
  project), `npx supabase db push` as the migration step, and a post-deploy smoke check
  (the deployed commit, sign-in, `/dashboard` and `/admin`). Application rollback is only
  possible while the migrated schema stays compatible with the previous application
  version; otherwise recovery requires a corrective migration. Migrations cannot be
  undone automatically, so migration compatibility and the rollback procedure should be
  planned and rehearsed per environment.

This stays out of scope for the submission (SPEC 1.2); the manual path under
"Production deployment path" remains the documented one.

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

Started from the Next.js + Supabase
[`with-supabase` starter](https://github.com/vercel/next.js/tree/canary/examples/with-supabase).
The public landing page at `/` is still that template's tutorial page; the application
itself lives under `/auth`, `/dashboard` and `/admin`.
