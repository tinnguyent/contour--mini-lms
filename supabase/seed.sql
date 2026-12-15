-- DEVELOPMENT ONLY. All accounts use password: Password123!
-- admin@example.com, student.a@example.com, student.b@example.com

with seed (id, email, first_name, last_name) as (
  values
    ('00000000-0000-0000-0000-000000000001'::uuid, 'admin@example.com', 'Ada', 'Admin'),
    ('00000000-0000-0000-0000-00000000000a'::uuid, 'student.a@example.com', 'Alice', 'Nguyen'),
    ('00000000-0000-0000-0000-00000000000b'::uuid, 'student.b@example.com', 'Bob', 'Tran')
)
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change
)
select
  '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated', email,
  extensions.crypt('Password123!', extensions.gen_salt('bf')), now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  jsonb_build_object('first_name', first_name, 'last_name', last_name),
  now(), now(),
  '', '', '', ''   -- GoTrue fails on NULL in these columns
from seed;

insert into auth.identities (
  provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at
)
select
  id::text, id,
  jsonb_build_object('sub', id::text, 'email', email, 'email_verified', true),
  'email', now(), now(), now()
from auth.users
where email like '%@example.com';

-- The sign-up trigger created every profile as a student.
update public.profiles set role = 'admin'
where id = '00000000-0000-0000-0000-000000000001';

-- Past rows cannot be inserted through the lifecycle trigger.
alter table public.consultations disable trigger consultations_lifecycle;

-- Times are relative to now, so every display status exists after any reset.
-- IDs are v4-shaped so strict UUID validation accepts them.
with base as (
  select date_bin(interval '15 minutes', now(), timestamptz '2000-01-01 00:00+00') as slot
)
insert into public.consultations (
  id, student_id, first_name, last_name, reason, scheduled_at, status, completed_at
)
select v.id::uuid, v.student_id::uuid, v.first_name, v.last_name, v.reason,
       base.slot + v.delta, v.status::public.consultation_status,
       case when v.completed then base.slot + v.delta + interval '1 hour' end
from base, (values
  ('00000000-0000-4000-8000-000000000101', '00000000-0000-0000-0000-00000000000a', 'Alice', 'Nguyen', 'Course selection',  interval '2 days',  'scheduled', false),
  ('00000000-0000-4000-8000-000000000102', '00000000-0000-0000-0000-00000000000a', 'Alice', 'Nguyen', 'Exam preparation',  interval '-1 day',  'scheduled', false),
  ('00000000-0000-4000-8000-000000000103', '00000000-0000-0000-0000-00000000000a', 'Alice', 'Nguyen', 'Essay feedback',    interval '-2 days', 'scheduled', true),
  ('00000000-0000-4000-8000-000000000104', '00000000-0000-0000-0000-00000000000a', 'Alice', 'Nguyen', 'Study plan',        interval '3 days',  'cancelled', false),
  ('00000000-0000-4000-8000-000000000201', '00000000-0000-0000-0000-00000000000b', 'Bob',   'Tran',   'Subject questions', interval '2 days',  'scheduled', false),
  ('00000000-0000-4000-8000-000000000202', '00000000-0000-0000-0000-00000000000b', 'Bob',   'Tran',   'Progress review',   interval '-3 days', 'scheduled', false)
) as v (id, student_id, first_name, last_name, reason, delta, status, completed);

alter table public.consultations enable trigger consultations_lifecycle;
