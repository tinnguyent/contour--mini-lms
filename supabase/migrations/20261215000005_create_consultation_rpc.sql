-- T5 API-22a: identify the consultation slot conflict without inspecting error
-- text. This RPC inserts with ON CONFLICT targeting ONLY the partial slot index
-- (student_id, scheduled_at) WHERE status = 'scheduled', so that index is the
-- conflict arbiter: a suppressed conflict is provably the slot conflict, while
-- any other unique violation is not suppressed and propagates as its own error.
--
-- SECURITY INVOKER (never DEFINER) keeps RLS policies, table grants and the
-- BEFORE INSERT lifecycle trigger in force. student_id is derived from auth.uid()
-- inside the database; the function takes no student id from the caller.
-- Empty search_path + schema-qualified names avoid search_path hijacking.

create function public.create_consultation(
  p_first_name   text,
  p_last_name    text,
  p_reason       text,
  p_scheduled_at timestamptz
) returns table (outcome text, consultation_id uuid)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id uuid;
begin
  insert into public.consultations
    (student_id, first_name, last_name, reason, scheduled_at)
  values
    ((select auth.uid()), p_first_name, p_last_name, p_reason, p_scheduled_at)
  on conflict (student_id, scheduled_at) where status = 'scheduled'
    do nothing
  returning id into v_id;

  if v_id is null then
    -- The only arbiter of this ON CONFLICT clause is the partial slot index, so
    -- a suppressed conflict can only be a duplicate slot for this student.
    return query select 'slot_taken'::text, null::uuid;
    return;
  end if;

  return query select 'created'::text, v_id;
end;
$$;

revoke execute on function public.create_consultation(text, text, text, timestamptz)
  from public, anon;
grant execute on function public.create_consultation(text, text, text, timestamptz)
  to authenticated;
