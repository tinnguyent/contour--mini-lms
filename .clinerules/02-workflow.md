# Workflow
1. Work on exactly one ticket from `docs/TICKETS.md`. Read the referenced spec IDs first.
2. Sensitive tickets (🔒): present a plan and wait for approval before writing files.
3. Write tests from the acceptance criteria. Run them and show they fail for the right reason.
4. Implement the smallest change that passes. Do not edit a test to make it pass without asking.
5. Run: `npx tsc --noEmit`, `npm run lint`, `npm test`; for DB changes also `npx supabase db reset && npx supabase test db`, then regenerate types.
6. Report: files changed, criteria met, anything unverified. Tick a box only after its check actually ran.
7. Append decisions to `docs/DECISIONS.md`: date, decision, one-line reason.
