-- T3: role helpers, RLS policies, lifecycle trigger

-- SECURITY DEFINER so that reading profiles here does not recurse into the profiles policy.
create function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role = 'admin'
  );
$$;

-- Writes are allow-listed to students, so a future role gets none by default.
create function public.is_student()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role = 'student'
  );
$$;

revoke execute on function public.is_admin(), public.is_student() from public, anon;
grant execute on function public.is_admin(), public.is_student() to authenticated;

create policy profiles_select_own_or_admin on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) or (select public.is_admin()));

create policy consultations_select_own_or_admin on public.consultations
  for select to authenticated
  using (student_id = (select auth.uid()) or (select public.is_admin()));

create policy consultations_insert_own on public.consultations
  for insert to authenticated
  with check (student_id = (select auth.uid()) and (select public.is_student()));

create policy consultations_update_own on public.consultations
  for update to authenticated
  using (student_id = (select auth.uid()) and (select public.is_student()))
  with check (student_id = (select auth.uid()) and (select public.is_student()));

-- Lifecycle rules (SEC-10). Custom SQLSTATEs: CL001 invalid state, CL002 slot in past.
create function public.enforce_consultation_rules()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_now constant timestamptz := now();
begin
  if tg_op = 'INSERT' then
    if new.status <> 'scheduled' or new.completed_at is not null then
      raise exception 'invalid initial state' using errcode = 'CL001';
    end if;
    if new.scheduled_at <= v_now then
      raise exception 'slot is not in the future' using errcode = 'CL002';
    end if;
    new.created_at := v_now;
    new.updated_at := v_now;
    return new;
  end if;

  if new.id is distinct from old.id
    or new.student_id is distinct from old.student_id
    or new.first_name is distinct from old.first_name
    or new.last_name is distinct from old.last_name
    or new.reason is distinct from old.reason
    or new.created_at is distinct from old.created_at
  then
    raise exception 'immutable field changed' using errcode = 'CL001';
  end if;

  if new.scheduled_at is distinct from old.scheduled_at then
    if old.status <> 'scheduled' or old.completed_at is not null or old.scheduled_at <= v_now then
      raise exception 'only upcoming consultations can be rescheduled' using errcode = 'CL001';
    end if;
    if new.scheduled_at <= v_now then
      raise exception 'slot is not in the future' using errcode = 'CL002';
    end if;
  end if;

  -- With two enum values, any change is either a cancel or an attempt to revive.
  if new.status is distinct from old.status then
    if old.status = 'cancelled' or old.completed_at is not null or old.scheduled_at <= v_now then
      raise exception 'status change not allowed' using errcode = 'CL001';
    end if;
  end if;

  if old.completed_at is null and new.completed_at is not null then
    if old.status <> 'scheduled' or old.scheduled_at > v_now then
      raise exception 'only past consultations can be completed' using errcode = 'CL001';
    end if;
    new.completed_at := v_now;
  elsif old.completed_at is not null and new.completed_at is not null then
    new.completed_at := old.completed_at;
  end if;

  new.updated_at := v_now;
  return new;
end;
$$;

create trigger consultations_lifecycle
  before insert or update on public.consultations
  for each row execute function public.enforce_consultation_rules();
