-- T3: owner reads require is_student(), so a future user_role value gains no
-- owner access until a policy grants it (ROLE-08). Admin reads use is_admin().
-- The SECURITY DEFINER helpers keep this recursion-free and the (select ...)
-- form keeps each helper an initplan (SEC-05). No grants change here.

drop policy profiles_select_own_or_admin on public.profiles;
create policy profiles_select_own_or_admin on public.profiles
  for select to authenticated
  using (
    (id = (select auth.uid()) and (select public.is_student()))
    or (select public.is_admin())
  );

drop policy consultations_select_own_or_admin on public.consultations;
create policy consultations_select_own_or_admin on public.consultations
  for select to authenticated
  using (
    (student_id = (select auth.uid()) and (select public.is_student()))
    or (select public.is_admin())
  );
