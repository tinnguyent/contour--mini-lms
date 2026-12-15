-- T7 API-22a: identify the reschedule slot conflict by the violated constraint
-- name instead of inspecting error text. This RPC performs the reschedule UPDATE
-- and, on a unique violation, reads CONSTRAINT_NAME from the structured
-- diagnostics; it returns 'slot_taken' ONLY when that name is the consultation
-- slot index (consultations_student_scheduled_at_unique). Any other unique
-- violation is re-raised and propagates (the service maps it to INTERNAL_ERROR).
--
-- SECURITY INVOKER (never DEFINER) keeps RLS policies, table grants and the
-- BEFORE UPDATE lifecycle trigger in force. student_id is derived from auth.uid()
-- inside the database; the caller cannot target another student's row.
-- Empty search_path + schema-qualified names avoid search_path hijacking.
--
-- Note: the 15-minute alignment rule (DATA-10) is enforced independently by the
-- consultations_slot_aligned CHECK constraint, so a misaligned value passed to
-- this RPC (e.g. by a client bypassing the API) raises 23514 and is never stored.

create function public.reschedule_consultation(
  p_id           uuid,
  p_scheduled_at timestamptz
) returns table (outcome text, consultation_id uuid)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id         uuid;
  v_constraint text;
begin
  update public.consultations
     set scheduled_at = p_scheduled_at
   where id = p_id
     and student_id = (select auth.uid())
  returning id into v_id;

  if v_id is null then
    return query select 'not_found'::text, null::uuid;
    return;
  end if;

  return query select 'updated'::text, v_id;
  return;

exception
  when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'consultations_student_scheduled_at_unique' then
      return query select 'slot_taken'::text, null::uuid;
      return;
    end if;
    raise;
end;
$$;

revoke execute on function public.reschedule_consultation(uuid, timestamp with time zone)
  from public, anon;
grant execute on function public.reschedule_consultation(uuid, timestamp with time zone)
  to authenticated;
