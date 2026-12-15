# Mini-LMS — Specification

Status: Draft v0.4 (2026-12-14)
Source of truth for implementation tickets, tests and README.

---

## 0. Conventions

Uppercase requirement terms follow BCP 14 ([RFC 2119](https://www.rfc-editor.org/rfc/rfc2119), [RFC 8174](https://www.rfc-editor.org/rfc/rfc8174)).

- Requirements have stable IDs; tickets and tests SHOULD reference them.
- `now()` means the database clock in UTC. This spec is authoritative until deliberately changed.

| Term | Meaning |
|---|---|
| Student | A self-registered user with role `student`. |
| Admin | A seeded user with role `admin`. Not a student. |
| Consultation | A booking made by a student for a given date and time. |
| Slot | A `scheduled_at` value aligned to 15 minutes. |
| Display status | A status derived at read time: `upcoming`, `past`, `completed`, `cancelled` (section 5). |
| Snapshot | Values copied onto a consultation (first name, last name) that are not updated when the profile changes. |

---

## 1. Scope

### 1.1 In scope

- Student sign-up, login and logout.
- Students manage their own consultations: create, list, reschedule, cancel, complete/uncomplete.
- Admins view all consultations (read-only).
- Enforce RBAC in the API and database (RLS and triggers).
- README: setup, assumptions, decisions, implementation, schema and migrations.
- Tests: SQL/RLS/triggers, API and Playwright E2E.

### 1.2 Out of scope

Do not build the following; they MAY be documented as future work:

- User administration or UI-based role changes.
- Admin consultation writes.
- Consultants, availability, rooms or cross-student slot conflicts.
- Notifications, email, calendar or payments.
- Profile editing, email changes or account deletion.
- Realtime, caching, queues or partitioning.
- Production infrastructure (Dockerfile, CI/CD, hosting). README SHOULD outline a deployment path.

---

## 2. Technical constraints

- **STACK-01** Use Next.js 16 App Router and strict TypeScript. Upgrade the starter template before feature work if needed.
- **STACK-02** Use Supabase PostgreSQL with `supabase-js` and `@supabase/ssr`.
- **STACK-03** Start from the `with-supabase` template where practical; retain `app/`, `components/` and `lib/`.
- **STACK-04** Expose consultation operations through Route Handlers in `app/api/`, not Server Actions. Template auth flows MAY remain.
- **STACK-05** Use shadcn/ui; keep custom CSS minimal.
- **STACK-06** Validate inputs with Zod; share schemas between API and forms where practical.
- **STACK-07** The app MUST run locally using Supabase CLI (Docker) and `npm`, without external accounts.

---

## 3. Roles and access

- **ROLE-01** MVP roles: `student` and `admin`; each user has exactly one role in `profiles.role`. Additional roles are out of scope. Preserve the extension point in ROLE-08.
- **ROLE-02** Sign-up MUST always create a `student`; request data and metadata MUST NOT set the role.
- **ROLE-03** Create admins only through seed data or SQL.
- **ROLE-04** Admins are not students and MUST NOT create or modify consultations.
- **ROLE-05** Users MUST NOT change their role, including through direct database access with their JWT.
- **ROLE-06** Centralize role checks in `public.is_admin()` and `public.is_student()` (DB) and `requireRole()` (API); do not duplicate inline checks.
- **ROLE-07** Never read roles from `user_metadata` or another user-editable source.
- **ROLE-08** Extensible RBAC is a design constraint, not a request for a generic permission engine. Adding a role SHOULD require only a new `user_role` value, policies for its access and minimal changes to shared helpers (`is_admin()`, `is_student()`, `requireRole()`). A new role MUST NOT gain any consultation access until a policy grants it. Do not build a permissions table, policy engine or role-management UI. Existing student/admin policies and routes MUST remain intact.

| Capability | Anonymous | Student | Admin |
|---|---|---|---|
| Sign up, log in | yes | n/a | log in only |
| Read own consultations | no | yes | no |
| Create / reschedule / cancel / complete own consultations | no | yes | no |
| Read all consultations | no | no | yes (read-only) |
| Read own profile | no | yes | yes |
| Read all profiles | no | no | yes |

---

## 4. Data model

### 4.1 Types

- `user_role`: `student`, `admin`.
- `consultation_status`: `scheduled`, `cancelled`.

### 4.2 Table `profiles`

| Column | Type | Rules |
|---|---|---|
| `id` | uuid, PK | References `auth.users(id)` with `ON DELETE CASCADE`. |
| `email` | text, not null | Copied from `auth.users` at sign-up. |
| `first_name` | text, not null | 1 to 100 characters after trimming. |
| `last_name` | text, not null | 1 to 100 characters after trimming. |
| `role` | `user_role`, not null | Default `student`. |
| `created_at` | timestamptz, not null | Default `now()`. |

- **DATA-01** A trigger on `auth.users` MUST create the profile at sign-up. It MUST read only `first_name` and `last_name` from the sign-up metadata, MUST copy the email, and MUST set `role = 'student'` regardless of any metadata.
- **DATA-02** Use `SECURITY DEFINER`, empty `search_path` and schema-qualified object names.
- **DATA-03** Reject sign-up if either name is blank.
- **DATA-04** Add `CHECK` constraints for trimmed name lengths (1–100). Use PostgreSQL `btrim()` semantics; API validation MUST match.

### 4.3 Table `consultations`

| Column | Type | Rules |
|---|---|---|
| `id` | uuid, PK | Default `gen_random_uuid()`. |
| `student_id` | uuid, not null | References `profiles(id)`. |
| `first_name` | text, not null | Snapshot. 1 to 100 characters after trimming. |
| `last_name` | text, not null | Snapshot. 1 to 100 characters after trimming. |
| `reason` | text, not null | 1 to 500 characters after trimming. |
| `scheduled_at` | timestamptz, not null | Stored in UTC. Slot-aligned. |
| `status` | `consultation_status`, not null | Default `scheduled`. |
| `completed_at` | timestamptz, null | Set by the server. `NULL` means not completed. |
| `created_at`, `updated_at` | timestamptz, not null | Database-controlled. Both default to `now()`; `updated_at` MUST be maintained by the lifecycle trigger. |

- **DATA-05** Add `CHECK` constraints: trimmed snapshot names 1–100 chars; trimmed reason 1–500 chars. Use PostgreSQL `btrim()` semantics; API validation MUST match.
- **DATA-10** Enforce 15-minute alignment with `CHECK (extract(epoch from scheduled_at) % 900 = 0)`.
- **DATA-11** Create a partial unique index on `(student_id, scheduled_at) WHERE status = 'scheduled'` (CONS-05).
- **DATA-12** Require `completed_at IS NULL` when `status = 'cancelled'`.
- **DATA-13** Index `(student_id, scheduled_at)` and `(scheduled_at)`.
- **DATA-14** Enforce time-dependent rules in SEC-10 and the API, not `CHECK` constraints.
- **DATA-15** Do not allow user hard-deletes; cancellation changes status.
- **DATA-16** `created_at` and `updated_at` MUST be controlled by the database. On insert, both MUST be set to the database clock regardless of client-supplied values. On update, `created_at` MUST remain unchanged and `updated_at` MUST be set to the database clock. Clients MUST NOT be able to set either value through the API.
- **DATA-17** `completed_at` MUST be controlled by the database lifecycle trigger. It MUST be `NULL` on insert, MUST be set to the database clock when a past consultation is marked complete, and MUST be set to `NULL` when a completed consultation is unmarked. Clients MUST NOT be able to set or overwrite it through the API.

### 4.4 View `consultations_with_status`

- **DATA-20** The view MUST expose all consultation columns plus `display_status`, computed in this order of precedence:
  1. `cancelled` when `status = 'cancelled'`
  2. `completed` when `completed_at IS NOT NULL`
  3. `upcoming` when `scheduled_at > now()`
  4. `past` otherwise
- **DATA-21** The view MUST be created with `security_invoker = true` so that RLS of the underlying table applies to the caller.
- **DATA-22** The view MUST be a plain view. Materialized views MUST NOT be used.
- **DATA-23** `display_status` MUST NOT be stored. No scheduled job MUST be required to keep it correct.

---

## 5. Consultation lifecycle

| Display status | Condition on stored columns | Reschedule | Cancel | Mark complete | Unmark complete |
|---|---|---|---|---|---|
| `upcoming` | `status='scheduled'`, `completed_at IS NULL`, `scheduled_at > now` | yes | yes | no | no |
| `past` | `status='scheduled'`, `completed_at IS NULL`, `scheduled_at <= now` | no | no | yes | no |
| `completed` | `status='scheduled'`, `completed_at IS NOT NULL` | no | no | no-op | yes (returns to `past`) |
| `cancelled` | `status='cancelled'` | no | no | no | no |

- **CONS-01 Create.** Require a future, aligned slot; set `status = 'scheduled'` and `completed_at = NULL`.
- **CONS-02 Reschedule.** Allow only for `upcoming`; the new slot must satisfy CONS-01 and CONS-05.
- **CONS-03 Cancel.** Allow only for `upcoming`. Set `status = 'cancelled'`; cancellation is irreversible. Create a new consultation instead of reactivating one.
- **CONS-04 Complete / uncomplete.** Complete only `past` consultations; server sets `completed_at` and ignores client values. Repeated completion preserves the timestamp. Uncomplete only `completed` consultations by setting it to `NULL`.
- **CONS-05 Conflict.** A student may have only one `scheduled` consultation per slot. Different students may share a slot; cancelled rows do not block it.
- **CONS-06 Immutable fields.** Keep `student_id`, names and `reason` immutable.
- **CONS-07 Time.** Store times in UTC; display and accept them in the browser time zone.

---

## 6. Functional requirements

### 6.1 Authentication

- **AUTH-01** The system MUST provide sign up, login and logout.
- **AUTH-02** The sign-up form MUST require email, password, first name and last name. It MUST NOT offer any role selection.
- **AUTH-03** Email confirmation MUST be disabled in the local setup so that a new student can log in immediately. The README MUST state that production requires confirmation, rate limiting and CAPTCHA.
- **AUTH-04** After login, a student MUST land on `/dashboard` and an admin on `/admin`. Both roles use the same login form.
- **AUTH-05** Unauthenticated requests to protected pages MUST redirect to the login page.
- **AUTH-06** A non-admin requesting `/admin` MUST be redirected to `/dashboard`. An admin requesting `/dashboard` MUST be redirected to `/admin`.
- **AUTH-07** The template's session refresh layer MUST be retained. It SHOULD use the Next.js 16 name `proxy.ts` (previously `middleware.ts`).

### 6.2 Student dashboard

- **STU-01** The dashboard MUST list only the logged-in student's consultations, with scheduled time, reason, display status and actions.
- **STU-02** The list MUST support a multi-select status filter (`upcoming`, `past`, `completed`, `cancelled`). With no selection it MUST show all statuses.
- **STU-03** The list MUST be paginated (section 7.4) and ordered by `scheduled_at` ascending.
- **STU-04** The complete checkbox MUST be enabled only for `past` and `completed` consultations. Reschedule and cancel actions MUST be available only for `upcoming` consultations. Other actions MUST be hidden or disabled.
- **STU-05** Cancel MUST require an explicit confirmation step.
- **STU-06** The UI MUST show loading, empty and error states.
- **STU-07** Every API error MUST be shown to the user with a clear message derived from the error `code` (section 7.3). A slot conflict MUST show a message equivalent to "You already have a consultation at this time."

### 6.3 Booking form

- **BOOK-01** The form MUST have first name, last name, reason and date/time.
- **BOOK-02** First name and last name MUST be pre-filled from the student's profile and MUST be editable.
- **BOOK-03** Editing the names in the form MUST NOT update the profile.
- **BOOK-04** The date/time input MUST offer 15-minute steps and MUST NOT allow past values.
- **BOOK-05** The form SHOULD validate with the same Zod schema as the API and MUST still display server-side errors.
- **BOOK-06** Reschedule MUST use the same date/time rules as BOOK-04.

### 6.4 Admin view

- **ADM-01** The admin page MUST list all consultations across all students, read-only, with student first name, last name, email, reason, scheduled time and display status.
- **ADM-02** The list MUST be paginated and ordered by `scheduled_at` ascending.
- **ADM-03** The email MUST come from `profiles` without one query per row.
- **ADM-04** The admin page MAY offer the same status filter as STU-02.
- **ADM-05** No create, edit, cancel or complete control MUST be shown to an admin.

---

## 7. API contract

### 7.1 General

- **API-01** Use JSON for all endpoints and UTC ISO 8601 timestamps.
- **API-02** Use shared `requireUser()` with `supabase.auth.getUser()` for authentication; never authenticate with `getSession()`.
- **API-03** Derive `student_id` only from the authenticated user, never request input.
- **API-04** Keep handlers thin; put business rules in `lib/services/` so they can be tested without HTTP.
- **API-05** Student endpoints (`/api/consultations/**`) MUST return `403` to an admin. Admin endpoints (`/api/admin/**`) MUST return `403` to a student. Unauthenticated calls MUST return `401`.
- **API-06** Return `404` for missing or another student’s consultation.

### 7.2 Endpoints

| Method and path | Purpose | Success |
|---|---|---|
| `POST /api/consultations` | Create. Body: `firstName`, `lastName`, `reason`, `scheduledAt`. | `201` with the consultation |
| `GET /api/consultations` | List own. Query: `status` (comma-separated display statuses), `limit`, `offset`. | `200` with a page |
| `PATCH /api/consultations/{id}` | Reschedule, cancel, or toggle completion. | `200` with the consultation |
| `GET /api/admin/consultations` | List all. Same query as the student list. | `200` with a page |

- **API-10** `PATCH` MUST accept exactly one of these bodies, and MUST reject any other shape with `400`:
  - `{ "scheduledAt": "<ISO>" }` reschedules.
  - `{ "status": "cancelled" }` cancels.
  - `{ "completed": true | false }` marks or unmarks completion.
- **API-11** A consultation JSON object MUST contain `id`, `firstName`, `lastName`, `reason`, `scheduledAt`, `status`, `completedAt`, `displayStatus`, `createdAt`. Admin items MUST also contain `student: { id, email }`.

### 7.3 Errors

- **API-20** Use `{ "error": { "code": string, "message": string, "details"?: unknown } }` for all errors.

| HTTP | `code` | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Malformed JSON, missing or wrongly typed fields, length limits, invalid `PATCH` shape, invalid query parameters. |
| 401 | `UNAUTHENTICATED` | No valid session. |
| 403 | `FORBIDDEN` | Wrong role for the endpoint. |
| 404 | `NOT_FOUND` | Consultation not found or not visible to the caller. |
| 409 | `SLOT_TAKEN` | The student already has a scheduled consultation at that time. |
| 409 | `INVALID_STATE` | The action is not allowed in the current display status. |
| 422 | `SLOT_IN_PAST` | `scheduledAt` is not in the future. |
| 422 | `SLOT_NOT_ALIGNED` | `scheduledAt` is not a multiple of 15 minutes (including non-zero seconds). |

- **API-21** Reject misaligned `scheduledAt`; never round it.
- **API-22** Detect conflicts through the unique constraint (`23505`), not check-then-insert.
- **API-22a** Map `23505` to `SLOT_TAKEN` only for the consultation-slot unique index (e.g. `consultations_student_scheduled_at_unique`). Verify whether Supabase exposes the constraint name. If not, use a narrowly scoped RPC/database-side result to identify it; never infer it from a generic error message.
- **API-23** Error messages MUST NOT leak internal details (SQL, stack traces, table names).

### 7.4 Pagination and filtering

- **API-30** `limit` defaults to 20 and MUST NOT exceed 50. `offset` defaults to 0. Out-of-range values MUST return `400`.
- **API-31** The list response MUST be `{ "data": [...], "pagination": { "limit", "offset", "hasMore" } }`. The implementation SHOULD fetch `limit + 1` rows to compute `hasMore` instead of running an exact count.
- **API-32** The `status` filter MUST accept one or more of `upcoming`, `past`, `completed`, `cancelled`, comma-separated. An unknown value MUST return `400`.

---

## 8. Security requirements

### 8.1 Trust model

- **SEC-01** Treat the browser as untrusted: users can call Supabase directly with the public URL/anon key and their JWT. Enforce access and business rules in the database, not only the API.
- **SEC-02** The service role key MUST NOT be used in student or admin request flows. It MUST NOT be exposed to the browser or to any `NEXT_PUBLIC_*` variable.
- **SEC-03** Never commit secrets. List required variables with placeholders in `.env.example`.

### 8.2 Row Level Security

- **SEC-04** Enable RLS on both tables, deny by default, and grant only the policies below. `anon` has no access.
- **SEC-04a** Every policy, function, trigger, view and grant MUST be defined in a migration under `supabase/migrations/`. Objects created or changed only through the Supabase Studio UI MUST NOT be relied on.
- **SEC-04b** Define explicit `GRANT`/`REVOKE`; RLS does not grant SQL privileges. `anon`: no access to these tables/view. `authenticated`: `SELECT` on profiles; `SELECT`/`INSERT`/`UPDATE` on consultations; `SELECT` on the view; `EXECUTE` on `is_admin()` and `is_student()`. No profile writes or consultation deletes. Document any extra grants. RLS still restricts rows and operations.
- **SEC-05** Policies MUST call `auth.uid()`, `is_admin()` and `is_student()` as `(select auth.uid())`, `(select public.is_admin())` and `(select public.is_student())`.
- **SEC-06** `profiles`: `SELECT` is allowed for the row owner and for admins. There MUST be no `INSERT`, `UPDATE` or `DELETE` policy for any user role.
- **SEC-07** `consultations`, `SELECT`: allowed for the owner and for admins.
- **SEC-08** `consultations`, `INSERT`: allowed only when `student_id = auth.uid()` and the caller is a student (`is_student()`).
- **SEC-09** `consultations`, `UPDATE`: allowed only on own rows and only for students, with the same condition in `USING` and `WITH CHECK`. There MUST be no `DELETE` policy.
- **SEC-09a** `is_admin()` and `is_student()` MUST each be `SECURITY DEFINER`, `STABLE`, with `search_path` set to empty. Execution MUST be revoked from `public` and `anon` and granted to `authenticated`.

### 8.3 Trigger rules

- **SEC-10** A `BEFORE INSERT OR UPDATE` trigger MUST enforce:
  1. On insert, `scheduled_at > now()`, `status = 'scheduled'` and `completed_at IS NULL`. The trigger MUST set `created_at` and `updated_at` to `now()`, regardless of supplied values.
  2. On update, `id`, `student_id`, `first_name`, `last_name`, `reason` and `created_at` are unchanged. The trigger MUST set `updated_at` to `now()`, regardless of the supplied value.
  3. When `scheduled_at` changes, the old row is `upcoming` and the new `scheduled_at > now()`.
  4. When `status` changes to `cancelled`, the old row is `upcoming`. A `cancelled` row never changes status again.
  5. When `completed_at` goes from `NULL` to a value, the old row is `past`. The trigger MUST overwrite the supplied value with `now()`. When it goes from a value to `NULL`, the old row is `completed`. A non-null `completed_at` that is already set MUST NOT change.
- **SEC-11** The API MUST apply the same rules before hitting the database so that it can return the specific error codes. The trigger is the last line of defense and MAY return generic errors.

### 8.4 Application security

- **SEC-20** Validate every body and query with Zod; reject unknown fields where practical.
- **SEC-21** Routes and pages MUST be protected by the template's proxy layer (AUTH-07) and by per-handler checks.
- **SEC-22** Rendering user-supplied text MUST rely on React escaping. `dangerouslySetInnerHTML` MUST NOT be used.
- **SEC-23** Document these production gaps in README: rate limiting, CAPTCHA, CSP, email confirmation and admin audit log.

---

## 9. Non-functional requirements

### 9.1 Scalability

- **NFR-01** List endpoints MUST be paginated with the limits in API-30.
- **NFR-02** Every column used in a `WHERE` or `ORDER BY` of the list queries or in a policy MUST be covered by an index (DATA-11, DATA-13).
- **NFR-03** The admin list MUST NOT run a query per row (ADM-03).
- **NFR-04** Two concurrent requests for the same slot MUST result in exactly one success and one `SLOT_TAKEN`.
- **NFR-05** The README SHOULD describe future work: keyset pagination, translating status filters into conditions on stored columns for large tables, rate limiting, partitioning or archiving by `scheduled_at`, read replica for admin queries, role as a JWT custom claim, a `user_roles` table if multiple roles per user become necessary.
- **NFR-06** The implementation MUST NOT add caching, queues or realtime features.

### 9.2 Quality and maintainability

- **NFR-10** `tsc --noEmit` and lint MUST pass.
- **NFR-11** Database types MUST be generated with `supabase gen types` and MUST NOT be edited by hand.
- **NFR-12** Store migrations in `supabase/migrations/`; `supabase db reset` MUST succeed on an empty database.
- **NFR-13** Keep naming, error shape, folder layout and validation consistent.
- **NFR-14** Decisions MUST be recorded in `docs/DECISIONS.md` with a short reason, to be reused in the README.
- **NFR-15** Use environment variables so the same build runs locally and in production.

### 9.3 Usability

- **NFR-20** Use labelled, keyboard-accessible controls.
- **NFR-21** Disable request buttons while pending.

---

## 10. Test requirements

- **TEST-01 SQL (`supabase/tests/`).** Database tests MUST run with simulated JWT claims and MUST verify database-level permissions, RLS and invariants:
  - Student A cannot read or update student B's consultations or profile.
  - An admin can read all consultations/profiles but cannot insert, update or delete rows.
  - A user cannot change `profiles.role`.
  - The view respects RLS (a student querying the view sees only their own rows).
  - The text-length `CHECK` constraints, 15-minute `CHECK`, partial unique index, timestamp integrity and each lifecycle trigger rule in SEC-10.
  - Effective PostgreSQL privileges match SEC-04b, independently of RLS policy behavior.
- **TEST-02 API (Vitest).** API/service tests MUST verify the HTTP contract and application behavior: authentication and role responses, validation/error-code mapping (including constraint-specific `23505` mapping), lifecycle behavior and pagination/filter parsing. They MUST include a concurrent double-booking attempt (NFR-04). Do not duplicate database-only RLS/trigger assertions already covered by TEST-01 unless needed to verify the API's error mapping.
- **TEST-03 E2E (Playwright).** E2E tests MUST verify complete user-visible journeys and critical role isolation, not repeat every SQL/API edge case. At minimum two flows MUST pass against a freshly reset local database:
  1. **Student lifecycle.** Sign up, create a consultation, see it in the list, try to book the same slot again and see the conflict message, reschedule it, cancel it, and see it under the `cancelled` filter.
  2. **Admin and isolation.** Log in as the seeded admin and see consultations of seeded students in the read-only list. Log in as a seeded student with a past consultation, mark it complete and then incomplete, and confirm that `/admin` is not accessible.
- **TEST-04** Seed data MUST contain one admin and two students with fixed UUIDs, and consultations in every display status (including at least one `past` consultation for TEST-03). Seed credentials MUST be documented in the README as development-only.
- **TEST-05** Write tests before each ticket where practical; confirm they fail before implementation.
- **TEST-06** Local Supabase Auth integration tests MUST verify: (a) `role: admin` metadata still creates a student; (b) profile-trigger failure fails sign-up and leaves no `auth.users` row. Test through the Auth API and verify the database outcome, not by calling the trigger alone.

---

## 11. Deliverables

- **DEL-01** A repository containing the application, `supabase/migrations/`, `supabase/seed.sql`, tests, and `.env.example`.
- **DEL-02** A `README.md` containing:
  - Prerequisites and exact setup, run and test commands.
  - Environment variables.
  - Seed accounts for development.
  - Assumptions and justifications (derived display status, API instead of Server Actions, RLS plus trigger, one-role-per-user design, error codes, immutable fields, email confirmation disabled locally).
  - A summary of the implementation and an architecture description including the two request paths to the database.
  - An "Extending RBAC" section: the steps to add a third role, and when to move from a single `profiles.role` column to a `user_roles` table with permissions. It MUST state the known trade-off: roles are an enum in the schema, so adding or changing one requires a migration and a deploy, and cannot be done from an admin UI.
  - Database schema and migrations overview.
  - Security notes and limitations, including that RLS policies are versioned in migrations like any other schema change.
  - What would be improved with more time (section 9.1 and SEC-23).
  - Intended production deployment path: hosting, how migrations are applied, and the Auth settings that must be configured outside of migrations.
- **DEL-03** The submission MUST run from a clean clone following only the README.

---

## 12. Assumptions to confirm

Confirm these assumptions; they make the requirements testable and may be changed deliberately.

1. **A-01** `first_name`, `last_name` and `reason` are immutable after creation (CONS-06). The assignment only requires reschedule and cancel.
2. **A-02** A consultation counts as "past" at its start time, so marking it complete is allowed from that moment.
3. **A-03** Admins and students use the same login form, with role-based redirect (AUTH-04).
4. **A-04** Student endpoints return `403` to an admin instead of an empty list (API-05).
5. **A-05** The `status` query parameter is a comma-separated list and the list is sorted by `scheduled_at` ascending (API-30, API-32).
6. **A-06** `INVALID_STATE` uses `409` and time-related validation uses `422` (section 7.3).
7. **A-07** Names are required at sign-up and the sign-up fails with a generic database error if they are blank, so the form MUST validate them first (DATA-03, AUTH-02).
8. **A-08** Password reset and the template's other auth pages MAY remain, but are not part of the tested scope.
