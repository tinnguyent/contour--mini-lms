-- T2: types, tables, constraints, indexes, view, privileges

create type public.user_role as enum ('student', 'admin');
create type public.consultation_status as enum ('scheduled', 'cancelled');

create table public.profiles (
  id         uuid primary key references auth.users (id) on delete cascade,
  email      text not null,
  first_name text not null check (char_length(btrim(first_name)) between 1 and 100),
  last_name  text not null check (char_length(btrim(last_name)) between 1 and 100),
  role       public.user_role not null default 'student',
  created_at timestamptz not null default now()
);

create table public.consultations (
  id           uuid primary key default gen_random_uuid(),
  student_id   uuid not null references public.profiles (id),
  first_name   text not null check (char_length(btrim(first_name)) between 1 and 100),
  last_name    text not null check (char_length(btrim(last_name)) between 1 and 100),
  reason       text not null check (char_length(btrim(reason)) between 1 and 500),
  scheduled_at timestamptz not null
    constraint consultations_slot_aligned check (extract(epoch from scheduled_at) % 900 = 0),
  status       public.consultation_status not null default 'scheduled',
  completed_at timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint consultations_cancelled_not_completed
    check (status <> 'cancelled' or completed_at is null)
);

-- The API matches this index name to return SLOT_TAKEN. Do not rename.
create unique index consultations_student_scheduled_at_unique
  on public.consultations (student_id, scheduled_at)
  where status = 'scheduled';
create index consultations_student_scheduled_at_idx
  on public.consultations (student_id, scheduled_at);
create index consultations_scheduled_at_idx
  on public.consultations (scheduled_at);

create view public.consultations_with_status
with (security_invoker = true) as
select
  c.*,
  case
    when c.status = 'cancelled' then 'cancelled'
    when c.completed_at is not null then 'completed'
    when c.scheduled_at > now() then 'upcoming'
    else 'past'
  end as display_status
from public.consultations c;

-- RLS on from the start: no policies yet means deny all.
alter table public.profiles enable row level security;
alter table public.consultations enable row level security;

-- Supabase may grant broad default privileges, so reset then grant explicitly (SEC-04b).
revoke all on table public.profiles, public.consultations, public.consultations_with_status
  from anon, authenticated;
grant select on table public.profiles to authenticated;
grant select, insert, update on table public.consultations to authenticated;
grant select on table public.consultations_with_status to authenticated;

-- Extra grant: test setup/verification only. The app never uses the service role.
grant select, insert, update, delete
  on table public.profiles, public.consultations to service_role;
grant select on table public.consultations_with_status to service_role;
