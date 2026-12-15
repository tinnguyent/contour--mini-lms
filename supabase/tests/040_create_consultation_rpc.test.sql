-- T5: create_consultation RPC (API-22a, SEC-04b, CONS-01/05, SEC-10).
-- Requires: npx supabase db reset. Run: npx supabase test db.
-- One transaction, rolled back. The RPC's ON CONFLICT arbiter is the partial
-- slot index, so a suppressed conflict is provably the slot conflict.

begin;

select plan(14);

-- Helpers ---------------------------------------------------------------------
create or replace function public.t5_slot(p_delta interval) returns timestamptz
language sql stable as $$
  select date_bin(interval '15 minutes', now(), timestamptz '2000-01-01 00:00:00+00') + p_delta;
$$;

create or replace function public.t5_jwt(p_uid uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
end;
$$;

create or replace function public.t5_capture(p_key text, p_value text) returns void
language plpgsql as $$
begin
  perform set_config(p_key, coalesce(p_value, ''), true);
end;
$$;

create or replace function public.t5_throwtest(sql text, wanted text) returns boolean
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
     where n.nspname = 'public' and p.proname = 'create_consultation')::int,
  1, 'create_consultation function exists');

select is(
  (select p.prosecdef from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'create_consultation'),
  false, 'create_consultation is SECURITY INVOKER');

select ok(
  exists (
    select 1 from pg_proc p
    cross join unnest(p.proconfig) as cfg
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'create_consultation'
      and cfg like 'search_path=%'
  ), 'create_consultation sets an explicit (empty) search_path');

select is(
  has_function_privilege('authenticated',
    'public.create_consultation(text,text,text,timestamp with time zone)', 'execute'),
  true, 'authenticated can execute create_consultation');

select is(
  has_function_privilege('anon',
    'public.create_consultation(text,text,text,timestamp with time zone)', 'execute'),
  false, 'anon cannot execute create_consultation');

-- ---------------------------------------------------------------------------
-- Student A: created, then the same slot is slot_taken (arbiter = slot index)
-- ---------------------------------------------------------------------------
set local role authenticated;
select public.t5_jwt('00000000-0000-0000-0000-00000000000a');
select public.t5_capture('t5.a_first', (
  select outcome || ':' || coalesce(consultation_id::text, 'null')
  from public.create_consultation('Alice', 'Nguyen', 'rpc first', public.t5_slot(interval '40 days'))));
select public.t5_capture('t5.a_second', (
  select outcome || ':' || coalesce(consultation_id::text, 'null')
  from public.create_consultation('Alice', 'Nguyen', 'rpc dup', public.t5_slot(interval '40 days'))));
reset role;

select is(split_part(current_setting('t5.a_first'), ':', 1),
  'created', 'first insert returns a created outcome');
select ok(split_part(current_setting('t5.a_first'), ':', 2) <> 'null',
  'created returns a non-null consultation id');
select is(split_part(current_setting('t5.a_second'), ':', 1),
  'slot_taken', 'duplicate slot returns slot_taken');
select is(split_part(current_setting('t5.a_second'), ':', 2),
  'null', 'slot_taken returns a null consultation id');
select is(
  (select count(*) from public.consultations
   where student_id = '00000000-0000-0000-0000-00000000000a'
     and scheduled_at = public.t5_slot(interval '40 days')
     and status = 'scheduled')::int,
  1, 'exactly one scheduled row exists for the student and slot');
select is(
  (select student_id from public.consultations
   where scheduled_at = public.t5_slot(interval '40 days')
     and status = 'scheduled'
   limit 1),
  '00000000-0000-0000-0000-00000000000a'::uuid,
  'student_id is derived from auth.uid()');

-- ---------------------------------------------------------------------------
-- A different student can book the same slot (CONS-05)
-- ---------------------------------------------------------------------------
set local role authenticated;
select public.t5_jwt('00000000-0000-0000-0000-00000000000b');
select public.t5_capture('t5.b_same_slot', (
  select outcome
  from public.create_consultation('Bob', 'Tran', 'rpc other', public.t5_slot(interval '40 days'))));
reset role;
select is(current_setting('t5.b_same_slot'), 'created',
  'a different student can book the same slot');

-- ---------------------------------------------------------------------------
-- Lifecycle trigger still enforced through the RPC (SEC-10)
-- ---------------------------------------------------------------------------
set local role authenticated;
select public.t5_jwt('00000000-0000-0000-0000-00000000000a');
select public.t5_capture('t5.a_past', public.t5_throwtest($q$
  select * from public.create_consultation('Alice', 'Nguyen', 'past', public.t5_slot(interval '-1 day'))
$q$, 'CL002')::text);
reset role;
select is(current_setting('t5.a_past')::boolean, true,
  'a past slot still raises CL002 through the RPC');

-- ---------------------------------------------------------------------------
-- An admin cannot insert (RLS WITH CHECK -> 42501)
-- ---------------------------------------------------------------------------
set local role authenticated;
select public.t5_jwt('00000000-0000-0000-0000-000000000001');
select public.t5_capture('t5.admin', public.t5_throwtest($q$
  select * from public.create_consultation('Ada', 'Admin', 'admin', public.t5_slot(interval '41 days'))
$q$, '42501')::text);
reset role;
select is(current_setting('t5.admin')::boolean, true,
  'an admin cannot create through the RPC (42501)');

select finish();
