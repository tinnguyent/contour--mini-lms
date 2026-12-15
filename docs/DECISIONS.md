# Decisions

- 2026-12-14: Consultation writes require `is_student()` instead of "not admin", so a new role gets no write access by default (ROLE-08, SEC-08/09).
- 2026-12-15: T2 refs corrected — `DATA-06` does not exist in SPEC v0.4, so it was removed from T2's references; `DATA-04` (profile names 1–100) and `DATA-05` (snapshot names 1–100 + reason 1–500, btrim semantics) cover those constraints.
- 2026-12-15: `throws_ok` is unreliable in the installed pgTAP build (every call reports failure even when the expected SQLSTATE is raised), so T2's CHECK-violation assertions use a local PL/pgSQL `t2_throwtest()` helper comparing `returned_sqlstate` instead.
- 2026-12-15: The partial unique index `consultations_student_scheduled_at_unique` name is preserved as-is so T5 can map `23505` to `SLOT_TAKEN` per API-22a (index name confirmed against the local stack).
- 2026-12-15: SEC-04b privileges are asserted with PostgreSQL's built-in `pg_catalog.has_table_privilege(role, table, privilege)` inside pgTAP `is()`; the installed pgTAP build exposes neither a `hasnt_table_privilege` nor a role-taking variant, so this checks effective privileges for `anon` and `authenticated` directly and matches SEC-04b.
