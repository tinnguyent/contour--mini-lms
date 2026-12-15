-- T3: lifecycle trigger rules (SEC-10, DATA-16, DATA-17, TEST-01).
-- Requires: npx supabase db reset. Run: npx supabase test db.
-- One transaction, rolled back. now() is transaction-stable, so timestamp
-- assertions are exact. Past/completed/cancelled fixtures are built with the
-- trigger disabled, exactly as seed.sql does, because SEC-10 refuses those
-- states for clients.

begin;

select plan(47);

-- Helpers -------------------------------------------------------------------
create or replace function public.t3_uid(p text) returns uuid
language sql immutable as $$
  select ('f0000000-0000-4000-8000-' || lpad(p, 12, '0'))::uuid;
$$;
create or replace function public.t3_student() returns uuid
language sql immutable as $$
  select 'e0000000-0000-4000-8000-0000000000e1'::uuid;
$$;
create or replace function public.t3_slot(p_delta interval) returns timestamptz
language sql stable as $$
  select date_bin(interval '15 minutes', now(), timestamptz '2000-01-01 00:00:00+00') + p_delta;
$$;
create or replace function public.t3_throwtest(sql text, wanted text) returns boolean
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
create or replace function public.t3_exec_count(sql text) returns bigint
language plpgsql as $$
declare affected bigint;
begin
  execute sql;
  get diagnostics affected = row_count;
  return affected;
end;
$$;
create or replace function public.t3_capture(p_key text, p_value text) returns void
language plpgsql as $$
begin
  perform set_config(p_key, coalesce(p_value, ''), true);
end;
$$;

-- Trigger wiring ------------------------------------------------------------
select is((select tgtype::int from pg_trigger where tgname = 'consultations_lifecycle'
           and tgrelid = 'public.consultations'::regclass),
  23, 'lifecycle trigger fires BEFORE INSERT OR UPDATE, row-level');
select is((select tgenabled::text from pg_trigger where tgname = 'consultations_lifecycle'),
  'O', 'lifecycle trigger is enabled');

-- Fixtures ------------------------------------------------------------------
insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change)
values (public.t3_student(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 't3.e@example.test', 'x', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{"first_name":"Eve","last_name":"Student"}'::jsonb, now(), now(), '', '', '', '');
insert into public.consultations (id, student_id, first_name, last_name, reason, scheduled_at)
values
  (public.t3_uid('101'), public.t3_student(), 'Eve', 'Student', 'upcoming', public.t3_slot(interval '1 hour')),
  (public.t3_uid('102'), public.t3_student(), 'Eve', 'Student', 'to cancel', public.t3_slot(interval '3 hours')),
  (public.t3_uid('602'), public.t3_student(), 'Eve', 'Student', 'student upcoming', public.t3_slot(interval '5 hours'));
alter table public.consultations disable trigger consultations_lifecycle;
insert into public.consultations (id, student_id, first_name, last_name, reason, scheduled_at, status, completed_at, created_at, updated_at)
values
  (public.t3_uid('201'), public.t3_student(), 'Eve', 'Student', 'past', public.t3_slot(interval '-1 hour'), 'scheduled', null, timestamptz '2020-01-01 00:00:00+00', timestamptz '2020-01-02 00:00:00+00'),
  (public.t3_uid('301'), public.t3_student(), 'Eve', 'Student', 'completed', public.t3_slot(interval '-3 hours'), 'scheduled', public.t3_slot(interval '-2 hours'), timestamptz '2020-01-01 00:00:00+00', timestamptz '2020-01-02 00:00:00+00'),
  (public.t3_uid('401'), public.t3_student(), 'Eve', 'Student', 'cancelled', public.t3_slot(interval '2 hours'), 'cancelled', null, timestamptz '2020-01-01 00:00:00+00', timestamptz '2020-01-02 00:00:00+00'),
  (public.t3_uid('601'), public.t3_student(), 'Eve', 'Student', 'student past', public.t3_slot(interval '-5 hours'), 'scheduled', null, timestamptz '2020-01-01 00:00:00+00', timestamptz '2020-01-02 00:00:00+00');
alter table public.consultations enable trigger consultations_lifecycle;

-- SEC-10 #1: insert --------------------------------------------------------
insert into public.consultations (id, student_id, first_name, last_name, reason, scheduled_at)
values (public.t3_uid('501'), public.t3_student(), 'Eve', 'Student', 'insert control', public.t3_slot(interval '7 hours'));
select is((select status::text from public.consultations where id = public.t3_uid('501')),
  'scheduled', 'insert forces status to scheduled');
select is((select completed_at from public.consultations where id = public.t3_uid('501')),
  null::timestamptz, 'insert leaves completed_at null');
select is((select created_at from public.consultations where id = public.t3_uid('501')),
  now(), 'insert sets created_at to the database clock');
select is((select updated_at from public.consultations where id = public.t3_uid('501')),
  now(), 'insert sets updated_at to the database clock');
insert into public.consultations (id, student_id, first_name, last_name, reason, scheduled_at, created_at, updated_at)
values (public.t3_uid('502'), public.t3_student(), 'Eve', 'Student', 'client timestamps', public.t3_slot(interval '8 hours'), timestamptz '1999-01-01 00:00:00+00', timestamptz '1999-01-02 00:00:00+00');
select is((select created_at from public.consultations where id = public.t3_uid('502')),
  now(), 'client-supplied created_at is overwritten');
select is((select updated_at from public.consultations where id = public.t3_uid('502')),
  now(), 'client-supplied updated_at is overwritten');
select is(public.t3_throwtest(c.stmt, c.code), true, c.description)
from (values
  ($q$insert into public.consultations (id, student_id, first_name, last_name, reason, scheduled_at) values (public.t3_uid('503'), public.t3_student(), 'Eve', 'Student', 'x', public.t3_slot(interval '-9 hours'))$q$, 'CL002', 'insert in the past is rejected (CL002)'),
  ($q$insert into public.consultations (id, student_id, first_name, last_name, reason, scheduled_at, status) values (public.t3_uid('504'), public.t3_student(), 'Eve', 'Student', 'x', public.t3_slot(interval '9 hours'), 'cancelled')$q$, 'CL001', 'insert with status cancelled is rejected (CL001)'),
  ($q$insert into public.consultations (id, student_id, first_name, last_name, reason, scheduled_at, completed_at) values (public.t3_uid('505'), public.t3_student(), 'Eve', 'Student', 'x', public.t3_slot(interval '9 hours'), now())$q$, 'CL001', 'insert with completed_at is rejected (CL001)')
) as c (stmt, code, description);

-- SEC-10 #2: immutable fields ----------------------------------------------
select is(public.t3_throwtest(c.stmt, 'CL001'), true, c.description)
from (values
  ($q$update public.consultations set id = public.t3_uid('111') where id = public.t3_uid('101')$q$, 'update cannot change id'),
  ($q$update public.consultations set student_id = '00000000-0000-0000-0000-00000000000a' where id = public.t3_uid('101')$q$, 'update cannot change student_id'),
  ($q$update public.consultations set first_name = 'Zed' where id = public.t3_uid('101')$q$, 'update cannot change first_name'),
  ($q$update public.consultations set last_name = 'Zed' where id = public.t3_uid('101')$q$, 'update cannot change last_name'),
  ($q$update public.consultations set reason = 'changed' where id = public.t3_uid('101')$q$, 'update cannot change reason'),
  ($q$update public.consultations set created_at = timestamptz '1999-01-01 00:00:00+00' where id = public.t3_uid('101')$q$, 'update cannot change created_at')
) as c (stmt, description);
update public.consultations set updated_at = timestamptz '1999-01-01 00:00:00+00' where id = public.t3_uid('101');
select is((select updated_at from public.consultations where id = public.t3_uid('101')),
  now(), 'update overwrites client-supplied updated_at with the database clock');
update public.consultations set updated_at = timestamptz '1999-01-01 00:00:00+00' where id = public.t3_uid('201');
select is((select created_at from public.consultations where id = public.t3_uid('201')),
  timestamptz '2020-01-01 00:00:00+00', 'update keeps created_at unchanged');
select is((select updated_at from public.consultations where id = public.t3_uid('201')),
  now(), 'update refreshes updated_at even on a past row');

-- SEC-10 #3: reschedule -----------------------------------------------------
update public.consultations set scheduled_at = public.t3_slot(interval '6 hours') where id = public.t3_uid('101');
select is((select scheduled_at from public.consultations where id = public.t3_uid('101')),
  public.t3_slot(interval '6 hours'), 'upcoming consultation can be rescheduled');
select is(public.t3_throwtest(c.stmt, c.code), true, c.description)
from (values
  ($q$update public.consultations set scheduled_at = public.t3_slot(interval '9 hours') where id = public.t3_uid('201')$q$, 'CL001', 'past consultation cannot be rescheduled'),
  ($q$update public.consultations set scheduled_at = public.t3_slot(interval '9 hours') where id = public.t3_uid('301')$q$, 'CL001', 'completed consultation cannot be rescheduled'),
  ($q$update public.consultations set scheduled_at = public.t3_slot(interval '9 hours') where id = public.t3_uid('401')$q$, 'CL001', 'cancelled consultation cannot be rescheduled'),
  ($q$update public.consultations set scheduled_at = public.t3_slot(interval '-8 hours') where id = public.t3_uid('101')$q$, 'CL002', 'cannot reschedule into the past (CL002)')
) as c (stmt, code, description);

-- SEC-10 #4: cancel ---------------------------------------------------------
update public.consultations set status = 'cancelled' where id = public.t3_uid('102');
select is((select status::text from public.consultations where id = public.t3_uid('102')),
  'cancelled', 'upcoming consultation can be cancelled');
select is(public.t3_throwtest(c.stmt, c.code), true, c.description)
from (values
  ($q$update public.consultations set status = 'cancelled' where id = public.t3_uid('201')$q$, 'CL001', 'past consultation cannot be cancelled'),
  ($q$update public.consultations set status = 'cancelled' where id = public.t3_uid('301')$q$, 'CL001', 'completed consultation cannot be cancelled'),
  ($q$update public.consultations set status = 'scheduled' where id = public.t3_uid('401')$q$, 'CL001', 'cancelled consultation cannot be revived')
) as c (stmt, code, description);
select is(public.t3_exec_count($q$update public.consultations set status = 'cancelled' where id = public.t3_uid('401')$q$),
  1::bigint, 'repeated cancel changes nothing and does not error');

-- SEC-10 #5: complete / uncomplete -----------------------------------------
update public.consultations set completed_at = timestamptz '1999-01-01 00:00:00+00' where id = public.t3_uid('201');
select is((select completed_at from public.consultations where id = public.t3_uid('201')),
  now(), 'completing a past consultation uses the database clock');
select is(public.t3_throwtest(c.stmt, 'CL001'), true, c.description)
from (values
  ($q$update public.consultations set completed_at = now() where id = public.t3_uid('101')$q$, 'upcoming consultation cannot be completed'),
  ($q$update public.consultations set completed_at = now() where id = public.t3_uid('401')$q$, 'cancelled consultation cannot be completed')
) as c (stmt, description);
update public.consultations set completed_at = timestamptz '1999-01-01 00:00:00+00' where id = public.t3_uid('201');
select is((select completed_at from public.consultations where id = public.t3_uid('201')),
  now(), 'repeated completion keeps the first timestamp');
update public.consultations set completed_at = now() where id = public.t3_uid('301');
select is((select completed_at from public.consultations where id = public.t3_uid('301')),
  public.t3_slot(interval '-2 hours'), 'an already-set completed_at is not changed');
select is(public.t3_throwtest($q$update public.consultations set status = 'cancelled' where id = public.t3_uid('201')$q$, 'CL001'),
  true, 'a completed consultation cannot be cancelled');
update public.consultations set completed_at = null where id = public.t3_uid('201');
select is((select completed_at from public.consultations where id = public.t3_uid('201')),
  null::timestamptz, 'uncompleting clears completed_at');
select is((select display_status from public.consultations_with_status where id = public.t3_uid('201')),
  'past', 'uncompleted consultation returns to past');
select is(public.t3_exec_count($q$update public.consultations set completed_at = null where id = public.t3_uid('101')$q$),
  1::bigint, 'uncomplete on a non-completed row is a no-op');
select is((select completed_at from public.consultations where id = public.t3_uid('101')),
  null::timestamptz, 'non-completed row stays uncompleted');

-- Client path: the same rules apply to a student's own rows (SEC-11) -------
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', public.t3_student(), 'role', 'authenticated')::text, true);
select public.t3_capture('t3.e_insert', public.t3_exec_count($q$
  insert into public.consultations (id, student_id, first_name, last_name, reason, scheduled_at, created_at, updated_at)
  values (public.t3_uid('506'), public.t3_student(), 'Eve', 'Student', 'student insert', public.t3_slot(interval '9 hours'), timestamptz '1999-01-01 00:00:00+00', timestamptz '1999-01-02 00:00:00+00')
$q$)::text);
select public.t3_capture('t3.e_ts', ((select created_at from public.consultations where id = public.t3_uid('506')) = now()
  and (select updated_at from public.consultations where id = public.t3_uid('506')) = now())::text);
select public.t3_capture('t3.e_completed_insert', public.t3_throwtest($q$
  insert into public.consultations (id, student_id, first_name, last_name, reason, scheduled_at, completed_at)
  values (public.t3_uid('507'), public.t3_student(), 'Eve', 'Student', 'x', public.t3_slot(interval '10 hours'), now())
$q$, 'CL001')::text);
select public.t3_capture('t3.e_complete', public.t3_exec_count($q$
  update public.consultations set completed_at = timestamptz '1999-01-01 00:00:00+00' where id = public.t3_uid('601')
$q$)::text);
select public.t3_capture('t3.e_completed_ts',
  ((select completed_at from public.consultations where id = public.t3_uid('601')) = now())::text);
select public.t3_capture('t3.e_complete_future', public.t3_throwtest($q$
  update public.consultations set completed_at = now() where id = public.t3_uid('602')
$q$, 'CL001')::text);
select public.t3_capture('t3.e_insert_past', public.t3_throwtest($q$
  insert into public.consultations (student_id, first_name, last_name, reason, scheduled_at)
  values (public.t3_student(), 'Eve', 'Student', 'x', public.t3_slot(interval '-11 hours'))
$q$, 'CL002')::text);
reset role;
select is(current_setting('t3.e_insert')::bigint, 1::bigint, 'student can insert own consultation');
select is(current_setting('t3.e_ts')::boolean, true, 'client timestamps are overwritten for a student insert');
select is(current_setting('t3.e_completed_insert')::boolean, true, 'student cannot supply completed_at on insert (CL001)');
select is(current_setting('t3.e_complete')::bigint, 1::bigint, 'student can complete own past consultation');
select is(current_setting('t3.e_completed_ts')::boolean, true, 'completion timestamp comes from the database for a student');
select is(current_setting('t3.e_complete_future')::boolean, true, 'student cannot complete an upcoming consultation (CL001)');
select is(current_setting('t3.e_insert_past')::boolean, true, 'student cannot book a past slot (CL002)');

select finish();
rollback;
