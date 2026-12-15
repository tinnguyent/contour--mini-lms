-- T2: schema validation (TEST-01).
-- Requires: npx supabase db reset  (loads migrations + seed)
-- Run:      npx supabase test db
-- All changes run in one transaction and are rolled back.
--
-- Covers DATA-04/05 (name/reason length CHECKs), DATA-10 (15-minute alignment),
-- DATA-11/13 (indexes), DATA-12 (cancelled => completed_at IS NULL),
-- DATA-20..23 (view + security_invoker), SEC-04/04b (RLS + grants).

begin;

select plan(89);

-- Helper: run SQL and return whether it throws the expected SQLSTATE.
create or replace function public.t2_throwtest(sql text, wanted text)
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

-- ---------------------------------------------------------------------------
-- Enums (4.1)
-- ---------------------------------------------------------------------------
select has_type('public', 'user_role', 'user_role enum exists');
select is((select count(*) from pg_enum e join pg_type t on t.oid=e.enumtypid join pg_namespace n on n.oid=t.typnamespace where n.nspname='public' and t.typname='user_role' and e.enumlabel='student')::int, 1, 'user_role has student label');
select is((select count(*) from pg_enum e join pg_type t on t.oid=e.enumtypid join pg_namespace n on n.oid=t.typnamespace where n.nspname='public' and t.typname='user_role' and e.enumlabel='admin')::int, 1, 'user_role has admin label');
select has_type('public', 'consultation_status', 'consultation_status enum exists');
select is((select count(*) from pg_enum e join pg_type t on t.oid=e.enumtypid join pg_namespace n on n.oid=t.typnamespace where n.nspname='public' and t.typname='consultation_status' and e.enumlabel='scheduled')::int, 1, 'consultation_status has scheduled label');
select is((select count(*) from pg_enum e join pg_type t on t.oid=e.enumtypid join pg_namespace n on n.oid=t.typnamespace where n.nspname='public' and t.typname='consultation_status' and e.enumlabel='cancelled')::int, 1, 'consultation_status has cancelled label');

-- ---------------------------------------------------------------------------
-- profiles table (4.2)
-- ---------------------------------------------------------------------------
select has_table('public', 'profiles', 'profiles table exists');
select has_column('public', 'profiles', 'id', 'profiles.id exists');
select has_column('public', 'profiles', 'email', 'profiles.email exists');
select has_column('public', 'profiles', 'first_name', 'profiles.first_name exists');
select has_column('public', 'profiles', 'last_name', 'profiles.last_name exists');
select has_column('public', 'profiles', 'role', 'profiles.role exists');
select has_column('public', 'profiles', 'created_at', 'profiles.created_at exists');
select col_not_null('public', 'profiles', 'id', 'profiles.id is not null');
select col_not_null('public', 'profiles', 'email', 'profiles.email is not null');
select col_not_null('public', 'profiles', 'first_name', 'profiles.first_name is not null');
select col_not_null('public', 'profiles', 'last_name', 'profiles.last_name is not null');
select col_not_null('public', 'profiles', 'role', 'profiles.role is not null');
select col_not_null('public', 'profiles', 'created_at', 'profiles.created_at is not null');
select has_pk('public', 'profiles', 'profiles primary key exists');
select is((select count(*) from pg_constraint c join pg_class t on t.oid=c.conrelid join pg_namespace n on n.oid=c.connamespace join pg_class rt on rt.oid=c.confrelid join pg_namespace rn on rn.oid=rt.relnamespace where n.nspname='public' and t.relname='profiles' and rn.nspname='auth' and rt.relname='users' and c.contype='f')::int, 1, 'profiles.id references auth.users.id');

-- ---------------------------------------------------------------------------
-- consultations table (4.3)
-- ---------------------------------------------------------------------------
select has_table('public', 'consultations', 'consultations table exists');
select has_column('public', 'consultations', 'id', 'consultations.id exists');
select has_column('public', 'consultations', 'student_id', 'consultations.student_id exists');
select has_column('public', 'consultations', 'first_name', 'consultations.first_name exists');
select has_column('public', 'consultations', 'last_name', 'consultations.last_name exists');
select has_column('public', 'consultations', 'reason', 'consultations.reason exists');
select has_column('public', 'consultations', 'scheduled_at', 'consultations.scheduled_at exists');
select has_column('public', 'consultations', 'status', 'consultations.status exists');
select has_column('public', 'consultations', 'completed_at', 'consultations.completed_at exists');
select has_column('public', 'consultations', 'created_at', 'consultations.created_at exists');
select has_column('public', 'consultations', 'updated_at', 'consultations.updated_at exists');
select col_not_null('public', 'consultations', 'id', 'consultations.id is not null');
select col_not_null('public', 'consultations', 'student_id', 'consultations.student_id is not null');
select col_not_null('public', 'consultations', 'first_name', 'consultations.first_name is not null');
select col_not_null('public', 'consultations', 'last_name', 'consultations.last_name is not null');
select col_not_null('public', 'consultations', 'reason', 'consultations.reason is not null');
select col_not_null('public', 'consultations', 'scheduled_at', 'consultations.scheduled_at is not null');
select col_not_null('public', 'consultations', 'status', 'consultations.status is not null');
select col_not_null('public', 'consultations', 'created_at', 'consultations.created_at is not null');
select col_not_null('public', 'consultations', 'updated_at', 'consultations.updated_at is not null');
select col_is_null('public', 'consultations', 'completed_at', 'consultations.completed_at is nullable');
select has_pk('public', 'consultations', 'consultations primary key exists');
select is((select count(*) from pg_constraint c join pg_class t on t.oid=c.conrelid join pg_namespace n on n.oid=c.connamespace join pg_class rt on rt.oid=c.confrelid join pg_namespace rn on rn.oid=rt.relnamespace where n.nspname='public' and t.relname='consultations' and rn.nspname='public' and rt.relname='profiles' and c.contype='f')::int, 1, 'consultations.student_id references profiles.id');

-- ---------------------------------------------------------------------------
-- Indexes (DATA-11, DATA-13)
-- ---------------------------------------------------------------------------
select is((select count(*) from pg_indexes where schemaname='public' and tablename='consultations' and indexname='consultations_student_scheduled_at_unique')::int, 1, 'partial unique index consultations_student_scheduled_at_unique exists');
select is((select count(*) from pg_indexes where schemaname='public' and tablename='consultations' and indexname='consultations_student_scheduled_at_idx')::int, 1, 'index consultations_student_scheduled_at_idx exists');
select is((select count(*) from pg_indexes where schemaname='public' and tablename='consultations' and indexname='consultations_scheduled_at_idx')::int, 1, 'index consultations_scheduled_at_idx exists');
select is((select count(*) from pg_indexes where schemaname='public' and tablename='consultations' and indexname='consultations_student_scheduled_at_unique' and indexdef ilike '%where%')::int, 1, 'partial unique index has a WHERE predicate');

-- ---------------------------------------------------------------------------
-- consultations_with_status view (DATA-20..23)
-- ---------------------------------------------------------------------------
select is((select count(*) from pg_views where schemaname='public' and viewname='consultations_with_status')::int, 1, 'consultations_with_status view exists');
select has_column('public', 'consultations_with_status', 'display_status', 'view has display_status column');
select is(coalesce(array_to_string((select reloptions from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relname='consultations_with_status' and n.nspname='public'), ','), ''), 'security_invoker=true', 'view has security_invoker=true');

-- ---------------------------------------------------------------------------
-- RLS enabled (SEC-04)
-- ---------------------------------------------------------------------------
select is((select relrowsecurity from pg_class where relname='profiles'), true, 'profiles has RLS enabled');
select is((select relrowsecurity from pg_class where relname='consultations'), true, 'consultations has RLS enabled');

-- ---------------------------------------------------------------------------
-- Grants / privileges (SEC-04b)
-- ---------------------------------------------------------------------------
-- anon: no access (SEC-04b), checked via has_table_privilege()
select is(pg_catalog.has_table_privilege('anon'::name, 'profiles'::name, 'SELECT'::text), false, 'anon cannot SELECT profiles');
select is(pg_catalog.has_table_privilege('anon'::name, 'profiles'::name, 'INSERT'::text), false, 'anon cannot INSERT profiles');
select is(pg_catalog.has_table_privilege('anon'::name, 'profiles'::name, 'UPDATE'::text), false, 'anon cannot UPDATE profiles');
select is(pg_catalog.has_table_privilege('anon'::name, 'profiles'::name, 'DELETE'::text), false, 'anon cannot DELETE profiles');
select is(pg_catalog.has_table_privilege('anon'::name, 'consultations'::name, 'SELECT'::text), false, 'anon cannot SELECT consultations');
select is(pg_catalog.has_table_privilege('anon'::name, 'consultations'::name, 'INSERT'::text), false, 'anon cannot INSERT consultations');
select is(pg_catalog.has_table_privilege('anon'::name, 'consultations'::name, 'UPDATE'::text), false, 'anon cannot UPDATE consultations');
select is(pg_catalog.has_table_privilege('anon'::name, 'consultations'::name, 'DELETE'::text), false, 'anon cannot DELETE consultations');
select is(pg_catalog.has_table_privilege('anon'::name, 'consultations_with_status'::name, 'SELECT'::text), false, 'anon cannot SELECT view');
-- authenticated (SEC-04b)
select is(pg_catalog.has_table_privilege('authenticated'::name, 'profiles'::name, 'SELECT'::text), true, 'authenticated can SELECT profiles');
select is(pg_catalog.has_table_privilege('authenticated'::name, 'profiles'::name, 'INSERT'::text), false, 'authenticated cannot INSERT profiles');
select is(pg_catalog.has_table_privilege('authenticated'::name, 'profiles'::name, 'UPDATE'::text), false, 'authenticated cannot UPDATE profiles');
select is(pg_catalog.has_table_privilege('authenticated'::name, 'profiles'::name, 'DELETE'::text), false, 'authenticated cannot DELETE profiles');
select is(pg_catalog.has_table_privilege('authenticated'::name, 'consultations'::name, 'SELECT'::text), true, 'authenticated can SELECT consultations');
select is(pg_catalog.has_table_privilege('authenticated'::name, 'consultations'::name, 'INSERT'::text), true, 'authenticated can INSERT consultations');
select is(pg_catalog.has_table_privilege('authenticated'::name, 'consultations'::name, 'UPDATE'::text), true, 'authenticated can UPDATE consultations');
select is(pg_catalog.has_table_privilege('authenticated'::name, 'consultations'::name, 'DELETE'::text), false, 'authenticated cannot DELETE consultations');
select is(pg_catalog.has_table_privilege('authenticated'::name, 'consultations_with_status'::name, 'SELECT'::text), true, 'authenticated can SELECT view');

-- ---------------------------------------------------------------------------
-- Fixtures: two students whose profiles are created by the sign-up trigger
-- ---------------------------------------------------------------------------
insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'a@example.test', 'x', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{"first_name":"Alice","last_name":"Nguyen"}'::jsonb, now(), now(), '', '', '', ''),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'b@example.test', 'x', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{"first_name":"Bob","last_name":"Tran"}'::jsonb, now(), now(), '', '', '', '');

-- ---------------------------------------------------------------------------
-- CHECK constraints reject invalid data (DATA-04, DATA-05, DATA-10, DATA-12)
-- ---------------------------------------------------------------------------
select is(public.t2_throwtest($$update public.profiles set first_name = '' where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'$$, '23514'), true, 'profiles rejects blank first_name');
select is(public.t2_throwtest($$update public.profiles set first_name = lpad('x', 101, 'x') where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'$$, '23514'), true, 'profiles rejects first_name over 100 chars');
select is(public.t2_throwtest($$insert into public.consultations (id, student_id, first_name, last_name, reason, scheduled_at, status) values ('d1000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '', 'X', 'reason', date_bin(interval '15 minutes', now(), timestamptz '2000-01-01 00:00+00') + interval '1 hour', 'scheduled')$$, '23514'), true, 'consultations rejects blank first_name');
select is(public.t2_throwtest($$insert into public.consultations (id, student_id, first_name, last_name, reason, scheduled_at, status) values ('d1000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'A', '', 'reason', date_bin(interval '15 minutes', now(), timestamptz '2000-01-01 00:00+00') + interval '1 hour', 'scheduled')$$, '23514'), true, 'consultations rejects blank last_name');
select is(public.t2_throwtest($$insert into public.consultations (id, student_id, first_name, last_name, reason, scheduled_at, status) values ('d1000000-0000-0000-0000-000000000003', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'A', 'B', '', date_bin(interval '15 minutes', now(), timestamptz '2000-01-01 00:00+00') + interval '1 hour', 'scheduled')$$, '23514'), true, 'consultations rejects blank reason');
select is(public.t2_throwtest($$insert into public.consultations (id, student_id, first_name, last_name, reason, scheduled_at, status) values ('d1000000-0000-0000-0000-000000000004', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'A', 'B', lpad('x', 501, 'x'), date_bin(interval '15 minutes', now(), timestamptz '2000-01-01 00:00+00') + interval '1 hour', 'scheduled')$$, '23514'), true, 'consultations rejects reason over 500 chars');
select is(public.t2_throwtest($$insert into public.consultations (id, student_id, first_name, last_name, reason, scheduled_at, status) values ('d1000000-0000-0000-0000-000000000005', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'A', 'B', 'reason', date_bin(interval '15 minutes', now(), timestamptz '2000-01-01 00:00+00') + interval '1 hour' + interval '7 minutes', 'scheduled')$$, '23514'), true, 'consultations rejects slot not on a 15-minute boundary');

-- ---------------------------------------------------------------------------
-- Lifecycle trigger temporarily disabled to build fixtures that the trigger
-- would otherwise reject (past slots, cancelled/completed rows).
-- ---------------------------------------------------------------------------
alter table public.consultations disable trigger consultations_lifecycle;

select is(public.t2_throwtest($$insert into public.consultations (id, student_id, first_name, last_name, reason, scheduled_at, status, completed_at) values ('d1000000-0000-0000-0000-000000000006', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'A', 'B', 'reason', date_bin(interval '15 minutes', now(), timestamptz '2000-01-01 00:00+00') + interval '1 hour', 'cancelled', now())$$, '23514'), true, 'consultations rejects cancelled row with completed_at');

insert into public.consultations (id, student_id, first_name, last_name, reason, scheduled_at, status, completed_at)
values
  ('c1000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Up', 'Coming', 'upcoming', date_bin(interval '15 minutes', now(), timestamptz '2000-01-01 00:00+00') + interval '2 hours', 'scheduled', null),
  ('c1000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Pas', 'tDue', 'past', date_bin(interval '15 minutes', now(), timestamptz '2000-01-01 00:00+00') - interval '2 hours', 'scheduled', null),
  ('c1000000-0000-0000-0000-000000000003', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Com', 'Plete', 'completed', date_bin(interval '15 minutes', now(), timestamptz '2000-01-01 00:00+00') - interval '3 hours', 'scheduled', date_bin(interval '15 minutes', now(), timestamptz '2000-01-01 00:00+00') - interval '2 hours'),
  ('c1000000-0000-0000-0000-000000000004', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Can', 'Cell', 'cancelled', date_bin(interval '15 minutes', now(), timestamptz '2000-01-01 00:00+00') + interval '3 hours', 'cancelled', null);

alter table public.consultations enable trigger consultations_lifecycle;

-- ---------------------------------------------------------------------------
-- Partial unique index: one scheduled consultation per student per slot (CONS-05)
-- ---------------------------------------------------------------------------
insert into public.consultations (id, student_id, first_name, last_name, reason, scheduled_at, status)
values ('e1000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'E', 'One', 'first', date_bin(interval '15 minutes', now(), timestamptz '2000-01-01 00:00+00') + interval '4 hours', 'scheduled');
select is((select count(*) from public.consultations where student_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' and scheduled_at = date_bin(interval '15 minutes', now(), timestamptz '2000-01-01 00:00+00') + interval '4 hours' and status = 'scheduled')::int, 1, 'student A has one scheduled consultation at the slot');
select is(public.t2_throwtest($$insert into public.consultations (id, student_id, first_name, last_name, reason, scheduled_at, status) values ('e1000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'E', 'Two', 'duplicate', date_bin(interval '15 minutes', now(), timestamptz '2000-01-01 00:00+00') + interval '4 hours', 'scheduled')$$, '23505'), true, 'same student + same scheduled slot rejects with 23505');

update public.consultations set status = 'cancelled' where id = 'e1000000-0000-0000-0000-000000000001';
select is((select count(*) from public.consultations where id = 'e1000000-0000-0000-0000-000000000001' and status = 'cancelled')::int, 1, 'existing row cancelled');
insert into public.consultations (id, student_id, first_name, last_name, reason, scheduled_at, status)
values ('e1000000-0000-0000-0000-000000000003', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'E', 'Three', 'after cancel', date_bin(interval '15 minutes', now(), timestamptz '2000-01-01 00:00+00') + interval '4 hours', 'scheduled');
select is((select count(*) from public.consultations where student_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' and scheduled_at = date_bin(interval '15 minutes', now(), timestamptz '2000-01-01 00:00+00') + interval '4 hours' and status = 'scheduled')::int, 1, 'same student can re-book the same slot after cancelling');
select is((select count(*) from public.consultations where student_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' and scheduled_at = date_bin(interval '15 minutes', now(), timestamptz '2000-01-01 00:00+00') + interval '4 hours' and status = 'scheduled')::int, 0, 'student B has no row at the slot yet');
insert into public.consultations (id, student_id, first_name, last_name, reason, scheduled_at, status)
values ('e1000000-0000-0000-0000-000000000004', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'B', 'One', 'different student', date_bin(interval '15 minutes', now(), timestamptz '2000-01-01 00:00+00') + interval '4 hours', 'scheduled');
select is((select count(*) from public.consultations where student_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' and scheduled_at = date_bin(interval '15 minutes', now(), timestamptz '2000-01-01 00:00+00') + interval '4 hours' and status = 'scheduled')::int, 1, 'different student can book the same slot');

-- ---------------------------------------------------------------------------
-- View display_status precedence (DATA-20)
-- ---------------------------------------------------------------------------
select is((select display_status from public.consultations_with_status where id = 'c1000000-0000-0000-0000-000000000001'), 'upcoming', 'future scheduled row is upcoming');
select is((select display_status from public.consultations_with_status where id = 'c1000000-0000-0000-0000-000000000002'), 'past', 'past scheduled row is past');
select is((select display_status from public.consultations_with_status where id = 'c1000000-0000-0000-0000-000000000003'), 'completed', 'past row with completed_at is completed');
select is((select display_status from public.consultations_with_status where id = 'c1000000-0000-0000-0000-000000000004'), 'cancelled', 'cancelled row is cancelled');

select finish();
rollback;
