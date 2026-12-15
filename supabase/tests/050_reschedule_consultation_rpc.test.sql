-- T7: reschedule_consultation RPC (API-22a, CONS-02/05, SEC-10, DATA-10).
-- Requires: npx supabase db reset. Run: npx supabase test db.
-- One transaction, rolled back. The RPC's exception handler reads CONSTRAINT_NAME
-- from the structured diagnostics and returns 'slot_taken' only for the slot
-- index; every other lifecycle/privilege rule still applies through RLS + trigger.

begin;

select plan(16);

-- Helpers ---------------------------------------------------------------------
create or replace function public.t7_slot(p_delta interval) returns timestamptz
language sql stable as $$
  select date_bin(interval '15 minutes', now(), timestamptz '2000-01-01 00:00:00+00') + p_delta;
$$;

create or replace function public.t7_jwt(p_uid uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
end;
$$;

create or replace function public.t7_capture(p_key text, p_value text) returns void
language plpgsql as $$
begin
  perform set_config(p_key, coalesce(p_value, ''), true);
end;
$$;

create or replace function public.t7_throwtest(sql text, wanted text) returns boolean
language plpgsql as $$
declare got text;
begin
  execute sql;
  return false;
exception when others then
  get stacked diagnostics got = returned_sqlstate;
  return got = wanted;
end;
$$;

-- ---------------------------------------------------------------------------
-- Function shape and privileges (SEC-04b, SEC-09a pattern)
-- ---------------------------------------------------------------------------
select is(
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'reschedule_consultation')::int,
  1, 'reschedule_consultation function exists');

select is(
  (select p.prosecdef from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'reschedule_consultation'),
  false, 'reschedule_consultation is SECURITY INVOKER');

select ok(
  exists (
    select 1 from pg_proc p
    cross join unnest(p.proconfig) as cfg
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'reschedule_consultation'
      and cfg like 'search_path=%'
  ), 'reschedule_consultation sets an explicit (empty) search_path');

select is(
  has_function_privilege('authenticated',
    'public.reschedule_consultation(uuid,timestamp with time zone)', 'execute'),
  true, 'authenticated can execute reschedule_consultation');

select is(
  has_function_privilege('anon',
    'public.reschedule_consultation(uuid,timestamp with time zone)', 'execute'),
  false, 'anon cannot execute reschedule_consultation');

-- ---------------------------------------------------------------------------
-- Fixtures (students A/B and admin come from seed). Upcoming rows insert with
-- the trigger enabled; the cancelled row needs the trigger disabled (SEC-10).
-- ---------------------------------------------------------------------------
insert into public.consultations (id, student_id, first_name, last_name, reason, scheduled_at)
values
  ('00000000-0000-4000-8000-000000000901', '00000000-0000-0000-0000-00000000000a', 'Alice', 'Nguyen', 't7 a1', public.t7_slot(interval '40 days')),
  ('00000000-0000-4000-8000-000000000902', '00000000-0000-0000-0000-00000000000a', 'Alice', 'Nguyen', 't7 a2', public.t7_slot(interval '41 days')),
  ('00000000-0000-4000-8000-000000000903', '00000000-0000-0000-0000-00000000000b', 'Bob',   'Tran',   't7 b1', public.t7_slot(interval '42 days'));

alter table public.consultations disable trigger consultations_lifecycle;
insert into public.consultations (id, student_id, first_name, last_name, reason, scheduled_at, status)
values ('00000000-0000-4000-8000-000000000904', '00000000-0000-0000-0000-00000000000a', 'Alice', 'Nguyen', 't7 cancelled', public.t7_slot(interval '45 days'), 'cancelled');
alter table public.consultations enable trigger consultations_lifecycle;

-- ---------------------------------------------------------------------------
-- Student A calls the RPC directly (authenticated role)
-- ---------------------------------------------------------------------------
set local role authenticated;
select public.t7_jwt('00000000-0000-0000-0000-00000000000a');
select public.t7_capture('t7.update', (
  select outcome || ':' || coalesce(consultation_id::text, 'null')
  from public.reschedule_consultation('00000000-0000-4000-8000-000000000901', public.t7_slot(interval '43 days'))));
select public.t7_capture('t7.conflict', (
  select outcome from public.reschedule_consultation('00000000-0000-4000-8000-000000000902', public.t7_slot(interval '43 days'))));
select public.t7_capture('t7.unknown', (
  select outcome from public.reschedule_consultation('00000000-0000-4000-8000-0000000009ff', public.t7_slot(interval '44 days'))));
select public.t7_capture('t7.foreign', (
  select outcome from public.reschedule_consultation('00000000-0000-4000-8000-000000000903', public.t7_slot(interval '44 days'))));
select public.t7_capture('t7.past', public.t7_throwtest(
  $q$select * from public.reschedule_consultation('00000000-0000-4000-8000-000000000902', public.t7_slot(interval '-1 day'))$q$, 'CL002')::text);
select public.t7_capture('t7.misaligned', public.t7_throwtest(
  $q$select * from public.reschedule_consultation('00000000-0000-4000-8000-000000000902', public.t7_slot(interval '44 days') + interval '7 minutes')$q$, '23514')::text);
select public.t7_capture('t7.cancelled', public.t7_throwtest(
  $q$select * from public.reschedule_consultation('00000000-0000-4000-8000-000000000904', public.t7_slot(interval '46 days'))$q$, 'CL001')::text);
reset role;

-- ---------------------------------------------------------------------------
-- Admin calls the RPC directly: RLS (is_student() false) -> not_found
-- ---------------------------------------------------------------------------
set local role authenticated;
select public.t7_jwt('00000000-0000-0000-0000-000000000001');
select public.t7_capture('t7.admin', (
  select outcome from public.reschedule_consultation('00000000-0000-4000-8000-000000000901', public.t7_slot(interval '47 days'))));
reset role;

-- ---------------------------------------------------------------------------
-- Assertions (captured after reset role; pgTAP state lives in a postgres-owned table)
-- ---------------------------------------------------------------------------
select is(split_part(current_setting('t7.update'), ':', 1),
  'updated', 'student can reschedule an own upcoming consultation');
select is(split_part(current_setting('t7.update'), ':', 2) <> 'null',
  true, 'updated returns a non-null consultation id');
select is((select scheduled_at from public.consultations where id = '00000000-0000-4000-8000-000000000901'),
  public.t7_slot(interval '43 days'), 'reschedule moved scheduled_at to the new slot');
select is(current_setting('t7.conflict'),
  'slot_taken', 'rescheduling into an occupied own slot returns slot_taken');
select is((select scheduled_at from public.consultations where id = '00000000-0000-4000-8000-000000000902'),
  public.t7_slot(interval '41 days'), 'a slot_taken conflict leaves the row unchanged');
select is(current_setting('t7.unknown'),
  'not_found', 'an unknown id returns not_found');
select is(current_setting('t7.foreign'),
  'not_found', 'another student''s row returns not_found');
select is(current_setting('t7.past')::boolean,
  true, 'rescheduling into the past raises CL002 through the RPC');
select is(current_setting('t7.misaligned')::boolean,
  true, 'rescheduling to a misaligned slot raises 23514 (15-minute CHECK)');
select is(current_setting('t7.cancelled')::boolean,
  true, 'rescheduling a cancelled consultation raises CL001');
select is(current_setting('t7.admin'),
  'not_found', 'an admin cannot reschedule through the RPC (RLS)');

select finish();
rollback;

