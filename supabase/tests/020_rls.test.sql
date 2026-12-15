-- T3: RLS, RBAC and privilege tests (TEST-01, ROLE-04..08, SEC-04b..SEC-09a).
-- Requires: npx supabase db reset   (loads migrations + seed)
-- Run:      npx supabase test db
-- All changes run in one transaction and are rolled back.
--
-- JWT simulation: `set local role authenticated` plus `request.jwt.claims`,
-- which is what auth.uid() reads.
-- pgTAP keeps its state in a session temp table owned by postgres, so every
-- assertion runs as postgres: the outcome of a role-scoped statement is
-- captured in a transaction-local GUC (t3_capture) and asserted after
-- `reset role`.
--
-- ROLE-08 is verified structurally, without adding a user_role value at
-- runtime: the capability matrix grants owner access to students only, so the
-- owner branch of each SELECT policy must require is_student(). No third role
-- is created or exercised here.

begin;

select plan(59);

-- ---------------------------------------------------------------------------
-- Helpers (rolled back with the transaction)
-- ---------------------------------------------------------------------------

-- Run SQL with the caller's privileges and compare the raised SQLSTATE.
create or replace function public.t3_throwtest(sql text, wanted text)
returns boolean
language plpgsql
as $$
declare
  got text;
begin
  execute sql;
  return false;
exception when others then
  get stacked diagnostics got = returned_sqlstate;
  return got = wanted;
end;
$$;

-- Run DML with the caller's privileges and return the affected row count.
create or replace function public.t3_exec_count(sql text)
returns bigint
language plpgsql
as $$
declare
  affected bigint;
begin
  execute sql;
  get diagnostics affected = row_count;
  return affected;
end;
$$;

-- Store an outcome in a transaction-local GUC; `reset role` does not clear it.
create or replace function public.t3_capture(p_key text, p_value text)
returns void
language plpgsql
as $$
begin
  perform set_config(p_key, coalesce(p_value, ''), true);
end;
$$;

-- Simulate the claims that auth.uid() reads.
create or replace function public.t3_jwt(p_uid uuid)
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
end;
$$;

-- A 15-minute aligned timestamp relative to the database clock.
create or replace function public.t3_slot(p_delta interval)
returns timestamptz
language sql
stable
as $$
  select date_bin(interval '15 minutes', now(), timestamptz '2000-01-01 00:00:00+00') + p_delta;
$$;

-- ---------------------------------------------------------------------------
-- TEST-04: seed data (asserted before fixtures are added)
-- ---------------------------------------------------------------------------
select is((select count(*) from public.profiles where role = 'admin')::bigint, 1::bigint,
  'seed: exactly one admin');
select is((select count(*) from public.profiles where role = 'student')::bigint, 2::bigint,
  'seed: exactly two students');
select is(
  (select count(*) from public.profiles
   where id in ('00000000-0000-0000-0000-000000000001',
                '00000000-0000-0000-0000-00000000000a',
                '00000000-0000-0000-0000-00000000000b'))::bigint,
  3::bigint,
  'seed: admin and both students use fixed UUIDs');
select is((select role::text from public.profiles
           where id = '00000000-0000-0000-0000-000000000001'),
  'admin', 'seed: fixed admin UUID has the admin role');
select ok(exists(select 1 from public.consultations_with_status where display_status = 'upcoming'),
  'seed: contains an upcoming consultation');
select ok(exists(select 1 from public.consultations_with_status where display_status = 'past'),
  'seed: contains a past consultation');
select ok(exists(select 1 from public.consultations_with_status where display_status = 'completed'),
  'seed: contains a completed consultation');
select ok(exists(select 1 from public.consultations_with_status where display_status = 'cancelled'),
  'seed: contains a cancelled consultation');
select ok(exists(select 1 from public.consultations_with_status
                 where student_id = '00000000-0000-0000-0000-00000000000a'
                   and display_status = 'past'),
  'seed: student A has a past consultation for TEST-03 flow 2');

-- ---------------------------------------------------------------------------
-- SEC-09a: role helper properties and privileges
-- ---------------------------------------------------------------------------
select is((select prosecdef from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = 'is_admin'),
  true, 'is_admin() is SECURITY DEFINER');
select is((select prosecdef from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = 'is_student'),
  true, 'is_student() is SECURITY DEFINER');
select is((select provolatile from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = 'is_admin'),
  's', 'is_admin() is STABLE');
select is((select provolatile from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = 'is_student'),
  's', 'is_student() is STABLE');
select ok((select 'search_path=""' = any (p.proconfig) from pg_proc p
           join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = 'is_admin'),
  'is_admin() pins an empty search_path');
select ok((select 'search_path=""' = any (p.proconfig) from pg_proc p
           join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = 'is_student'),
  'is_student() pins an empty search_path');
select is(has_function_privilege('anon', 'public.is_admin()', 'execute'), false,
  'anon cannot EXECUTE is_admin()');
select is(has_function_privilege('anon', 'public.is_student()', 'execute'), false,
  'anon cannot EXECUTE is_student()');
select is(has_function_privilege('authenticated', 'public.is_admin()', 'execute'), true,
  'authenticated can EXECUTE is_admin()');
select is(has_function_privilege('authenticated', 'public.is_student()', 'execute'), true,
  'authenticated can EXECUTE is_student()');

set local role anon;
select public.t3_capture('t3.anon_is_admin',
  public.t3_throwtest('select public.is_admin()', '42501')::text);
select public.t3_capture('t3.anon_is_student',
  public.t3_throwtest('select public.is_student()', '42501')::text);
reset role;
select is(current_setting('t3.anon_is_admin')::boolean, true,
  'anon cannot execute is_admin() at runtime');
select is(current_setting('t3.anon_is_student')::boolean, true,
  'anon cannot execute is_student() at runtime');

-- ---------------------------------------------------------------------------
-- Policy shape (SEC-06, SEC-08, SEC-09)
-- ---------------------------------------------------------------------------
select is((select count(*) from pg_policies where schemaname = 'public'
           and tablename = 'profiles' and cmd = 'SELECT')::bigint,
  1::bigint, 'profiles has exactly one SELECT policy');
select is((select count(*) from pg_policies where schemaname = 'public'
           and tablename = 'profiles' and cmd in ('INSERT', 'UPDATE', 'DELETE'))::bigint,
  0::bigint, 'profiles has no INSERT/UPDATE/DELETE policy');
select is((select count(*) from pg_policies where schemaname = 'public'
           and tablename = 'consultations' and cmd = 'DELETE')::bigint,
  0::bigint, 'consultations has no DELETE policy');
select ok((select with_check ~* 'is_student' from pg_policies where schemaname = 'public'
           and tablename = 'consultations' and cmd = 'INSERT'),
  'consultations INSERT WITH CHECK requires is_student()');
select ok((select qual ~* 'is_student' from pg_policies where schemaname = 'public'
           and tablename = 'consultations' and cmd = 'UPDATE'),
  'consultations UPDATE USING requires is_student()');
select ok((select with_check ~* 'is_student' from pg_policies where schemaname = 'public'
           and tablename = 'consultations' and cmd = 'UPDATE'),
  'consultations UPDATE WITH CHECK requires is_student()');

-- ---------------------------------------------------------------------------
-- ROLE-08: owner access is granted to students only (structural)
-- ---------------------------------------------------------------------------
select ok((select qual ~* 'is_student' from pg_policies where schemaname = 'public'
           and tablename = 'profiles' and cmd = 'SELECT'),
  'profiles SELECT owner branch requires is_student() (ROLE-08)');
select ok((select qual ~* 'is_student' from pg_policies where schemaname = 'public'
           and tablename = 'consultations' and cmd = 'SELECT'),
  'consultations SELECT owner branch requires is_student() (ROLE-08)');
select ok((select qual ~* 'is_admin' from pg_policies where schemaname = 'public'
           and tablename = 'profiles' and cmd = 'SELECT'),
  'profiles SELECT admin branch uses is_admin()');
select ok((select qual ~* 'is_admin' from pg_policies where schemaname = 'public'
           and tablename = 'consultations' and cmd = 'SELECT'),
  'consultations SELECT admin branch uses is_admin()');
select ok((select qual ~* 'auth[.]uid' from pg_policies where schemaname = 'public'
           and tablename = 'profiles' and cmd = 'SELECT'),
  'profiles SELECT owner branch compares auth.uid()');
select ok((select qual ~* 'auth[.]uid' from pg_policies where schemaname = 'public'
           and tablename = 'consultations' and cmd = 'SELECT'),
  'consultations SELECT owner branch compares auth.uid()');

-- ---------------------------------------------------------------------------
-- Fixtures: two students and one admin created through the sign-up trigger
-- ---------------------------------------------------------------------------
insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change)
values
  ('a0000000-0000-4000-8000-0000000000a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 't3.a@example.test', 'x', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{"first_name":"Alice","last_name":"Nguyen"}'::jsonb, now(), now(), '', '', '', '');
insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change)
values
  ('b0000000-0000-4000-8000-0000000000b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 't3.b@example.test', 'x', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{"first_name":"Bob","last_name":"Tran"}'::jsonb, now(), now(), '', '', '', '');
insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change)
values
  ('c0000000-0000-4000-8000-0000000000c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 't3.admin@example.test', 'x', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{"first_name":"Cara","last_name":"Admin"}'::jsonb, now(), now(), '', '', '', '');

-- ROLE-03: admins are created through SQL, never through sign-up.
update public.profiles set role = 'admin' where id = 'c0000000-0000-4000-8000-0000000000c1';
insert into public.consultations (id, student_id, first_name, last_name, reason, scheduled_at)
values
  ('d0000000-0000-4000-8000-0000000000a1', 'a0000000-0000-4000-8000-0000000000a1', 'Alice', 'Nguyen', 'A one', public.t3_slot(interval '1 hour')),
  ('d0000000-0000-4000-8000-0000000000a2', 'a0000000-0000-4000-8000-0000000000a1', 'Alice', 'Nguyen', 'A two', public.t3_slot(interval '2 hours')),
  ('d0000000-0000-4000-8000-0000000000b1', 'b0000000-0000-4000-8000-0000000000b1', 'Bob', 'Tran', 'B one', public.t3_slot(interval '1 hour')),
  ('d0000000-0000-4000-8000-0000000000b2', 'b0000000-0000-4000-8000-0000000000b1', 'Bob', 'Tran', 'B two', public.t3_slot(interval '3 hours'));

-- ---------------------------------------------------------------------------
-- Role helper behaviour (ROLE-04: admins are not students)
-- ---------------------------------------------------------------------------
set local role authenticated;
select public.t3_jwt('a0000000-0000-4000-8000-0000000000a1');
select public.t3_capture('t3.a_is_student', public.is_student()::text);
select public.t3_capture('t3.a_is_admin', public.is_admin()::text);
reset role;
select is(current_setting('t3.a_is_student')::boolean, true, 'student: is_student() is true');
select is(current_setting('t3.a_is_admin')::boolean, false, 'student: is_admin() is false');
set local role authenticated;
select public.t3_jwt('c0000000-0000-4000-8000-0000000000c1');
select public.t3_capture('t3.admin_is_student', public.is_student()::text);
select public.t3_capture('t3.admin_is_admin', public.is_admin()::text);
reset role;
select is(current_setting('t3.admin_is_student')::boolean, false, 'admin: is_student() is false');
select is(current_setting('t3.admin_is_admin')::boolean, true, 'admin: is_admin() is true');

-- ---------------------------------------------------------------------------
-- Student A: owner isolation (SEC-06, SEC-07, SEC-09)
-- ---------------------------------------------------------------------------
set local role authenticated;
select public.t3_jwt('a0000000-0000-4000-8000-0000000000a1');
select public.t3_capture('t3.a_consults', (select count(*) from public.consultations)::text);
select public.t3_capture('t3.a_own_consults', (select count(*) from public.consultations
  where student_id = 'a0000000-0000-4000-8000-0000000000a1')::text);
select public.t3_capture('t3.a_b_row', (select count(*) from public.consultations
  where id = 'd0000000-0000-4000-8000-0000000000b1')::text);
select public.t3_capture('t3.a_profiles', (select count(*) from public.profiles)::text);
select public.t3_capture('t3.a_own_profile', (select count(*) from public.profiles
  where id = 'a0000000-0000-4000-8000-0000000000a1')::text);
select public.t3_capture('t3.a_b_profile', (select count(*) from public.profiles
  where id = 'b0000000-0000-4000-8000-0000000000b1')::text);
select public.t3_capture('t3.a_view', (select count(*) from public.consultations_with_status)::text);
select public.t3_capture('t3.a_update_b', public.t3_exec_count($q$
  update public.consultations set reason = 'hacked'
  where id = 'd0000000-0000-4000-8000-0000000000b1'
$q$)::text);
select public.t3_capture('t3.a_update_own', public.t3_exec_count($q$
  update public.consultations set scheduled_at = public.t3_slot(interval '6 hours')
  where id = 'd0000000-0000-4000-8000-0000000000a1'
$q$)::text);
select public.t3_capture('t3.a_move_own', public.t3_throwtest($q$
  update public.consultations set student_id = 'b0000000-0000-4000-8000-0000000000b1'
  where id = 'd0000000-0000-4000-8000-0000000000a2'
$q$, 'CL001')::text);
select public.t3_capture('t3.a_insert_for_b', public.t3_throwtest($q$
  insert into public.consultations (student_id, first_name, last_name, reason, scheduled_at)
  values ('b0000000-0000-4000-8000-0000000000b1', 'X', 'Y', 'r', public.t3_slot(interval '7 hours'))
$q$, '42501')::text);
select public.t3_capture('t3.a_insert_own', public.t3_exec_count($q$
  insert into public.consultations (student_id, first_name, last_name, reason, scheduled_at)
  values ('a0000000-0000-4000-8000-0000000000a1', 'Alice', 'Nguyen', 'own insert', public.t3_slot(interval '8 hours'))
$q$)::text);
select public.t3_capture('t3.a_delete', public.t3_throwtest($q$
  delete from public.consultations where id = 'd0000000-0000-4000-8000-0000000000a1'
$q$, '42501')::text);
select public.t3_capture('t3.a_role', public.t3_throwtest($q$
  update public.profiles set role = 'admin' where id = 'a0000000-0000-4000-8000-0000000000a1'
$q$, '42501')::text);
reset role;

select is(current_setting('t3.a_consults')::bigint,
  current_setting('t3.a_own_consults')::bigint,
  'student A sees only own consultations');
select is(current_setting('t3.a_b_row')::bigint, 0::bigint,
  'student A cannot select student B''s consultation');
select is(current_setting('t3.a_profiles')::bigint,
  (select count(*) from public.profiles where id = 'a0000000-0000-4000-8000-0000000000a1'),
  'student A sees only own profile');
select is(current_setting('t3.a_b_profile')::bigint, 0::bigint,
  'student A cannot select student B''s profile');
select is(current_setting('t3.a_view')::bigint,
  current_setting('t3.a_own_consults')::bigint,
  'the view respects RLS for student A');
select is(current_setting('t3.a_update_b')::bigint, 0::bigint,
  'student A cannot update student B''s consultation (0 rows)');
select is((select reason from public.consultations where id = 'd0000000-0000-4000-8000-0000000000b1'),
  'B one', 'student B''s consultation is unchanged after the attempt');
select is(current_setting('t3.a_update_own')::bigint, 1::bigint,
  'student A can reschedule own consultation');
select is((select count(*) from public.consultations
           where id = 'd0000000-0000-4000-8000-0000000000a1'
             and scheduled_at = public.t3_slot(interval '6 hours'))::bigint,
  1::bigint, 'student A''s reschedule was applied');
select is(current_setting('t3.a_move_own')::boolean, true,
  'student A cannot move a row to another student');
select is(current_setting('t3.a_insert_for_b')::boolean, true,
  'student A cannot insert a consultation for student B');
select is(current_setting('t3.a_insert_own')::bigint, 1::bigint,
  'student A can insert own consultation');
select is(current_setting('t3.a_delete')::boolean, true,
  'student A cannot delete consultations');
select is(current_setting('t3.a_role')::boolean, true,
  'student A cannot change a profile role');

-- ---------------------------------------------------------------------------
-- Admin: read everything, write nothing (ROLE-04, SEC-06, SEC-07)
-- ---------------------------------------------------------------------------
set local role authenticated;
select public.t3_jwt('c0000000-0000-4000-8000-0000000000c1');
select public.t3_capture('t3.admin_consults', (select count(*) from public.consultations)::text);
select public.t3_capture('t3.admin_profiles', (select count(*) from public.profiles)::text);
select public.t3_capture('t3.admin_view', (select count(*) from public.consultations_with_status)::text);
select public.t3_capture('t3.admin_insert', public.t3_throwtest($q$
  insert into public.consultations (student_id, first_name, last_name, reason, scheduled_at)
  values ('a0000000-0000-4000-8000-0000000000a1', 'X', 'Y', 'r', public.t3_slot(interval '9 hours'))
$q$, '42501')::text);
select public.t3_capture('t3.admin_update', public.t3_exec_count($q$
  update public.consultations set status = 'cancelled'
  where id = 'd0000000-0000-4000-8000-0000000000b1'
$q$)::text);
select public.t3_capture('t3.admin_delete', public.t3_throwtest($q$
  delete from public.consultations where id = 'd0000000-0000-4000-8000-0000000000b2'
$q$, '42501')::text);
select public.t3_capture('t3.admin_role', public.t3_throwtest($q$
  update public.profiles set role = 'student' where id = 'a0000000-0000-4000-8000-0000000000a1'
$q$, '42501')::text);
reset role;

select is(current_setting('t3.admin_consults')::bigint,
  (select count(*) from public.consultations),
  'admin sees every consultation');
select is(current_setting('t3.admin_profiles')::bigint,
  (select count(*) from public.profiles),
  'admin sees every profile');
select is(current_setting('t3.admin_view')::bigint,
  (select count(*) from public.consultations),
  'admin sees every row through the view');
select is(current_setting('t3.admin_insert')::boolean, true,
  'admin cannot insert consultations');
select is(current_setting('t3.admin_update')::bigint, 0::bigint,
  'admin UPDATE affects 0 rows');
select is(current_setting('t3.admin_delete')::boolean, true,
  'admin cannot delete consultations');
select is(current_setting('t3.admin_role')::boolean, true,
  'admin cannot change a profile role');
select is((select role::text from public.profiles where id = 'a0000000-0000-4000-8000-0000000000a1'),
  'student', 'student A''s role is unchanged after both attempts');

select finish();
rollback;
