# How this project was built (AI-assisted, human-owned)

This repository was implemented with an AI coding assistant (Cline) working under
explicit human direction. The point of this document is transparency: which steps the
AI did, which decisions a human made, and where the evidence lives.

It deliberately contains no chat logs, temporary prompts, credentials or personal
information — only the process and the artefacts it produced.

---

## 1. Requirement analysis and task breakdown

- `docs/SPEC.md` is the source of truth. It was written before implementation and uses
  stable requirement IDs (`API-20`, `DATA-20`, `SEC-10`, …), so every ticket, test and
  README claim can point at one.
- `docs/TICKETS.md` breaks the spec into one ticket per task (`T1` … `T13`), each with
  the requirement IDs it covers and written acceptance criteria. Tickets marked 🔒
  (migrations, auth, API) require a plan and explicit approval before any file is
  written.
- Work happens on exactly one ticket at a time. Scope outside the ticket — or anything
  the spec does not cover — is reported as a question instead of being invented.

## 2. Plan Mode: investigation before planning

Before writing code, the assistant investigates in a read-only mode:

- reads the relevant spec sections, tickets and `docs/DECISIONS.md` entries;
- inspects the actual code, migrations, generated types, test configs and bundled
  Next.js documentation (`node_modules/next/dist/docs/`);
- verifies runtime facts with read-only commands (`git`, `npx supabase status`,
  `--help` output, file listings) rather than assuming them;
- produces a plan: original ticket text, referenced requirements, current state, what
  earlier tickets already completed, remaining work, risks, the exact files likely to
  change, a test-first sequence and the commands that will prove the work.

## 3. Human review and approval of plans

The plan is reviewed by a human before implementation, and this is where the important
decisions are made or corrected — for example the scope of a ticket, which files may be
touched, whether a dependency is acceptable, and how a limitation must be recorded.

Two-way constraints are agreed up front. Typical examples from this project:

- "Do not modify application code, migrations, seed data, dependencies or tests for a
  documentation ticket."
- "Do not tick an acceptance criterion until its check has actually run."
- "If a check cannot be run honestly, report the limitation instead of claiming a pass."

## 4. Act Mode: implementation

Only after approval does the assistant edit files. Working rules:

1. Write the test or the failing check first where one exists, and show it failing for
   the right reason.
2. Implement the smallest change that satisfies the ticket.
3. Keep the agreed architecture: thin Route Handlers, business rules in `lib/services/`,
   database rules in migrations, one error shape, no new dependency without approval.
4. Record every non-obvious decision in `docs/DECISIONS.md` with a date and a one-line
   reason, so the README and the code review can reuse it.

## 5. Automated testing and validation

Every ticket ends with the same runnable evidence, recorded in `docs/TICKETS.md`:

| Layer | Command |
|---|---|
| Types | `npx tsc --noEmit` |
| Lint | `npm run lint` |
| Unit, API and service tests (Vitest) | `npm test` |
| Database rules (pgTAP) | `npx supabase db reset && npx supabase test db` |
| Production build | `npm run build` |
| User journeys (Playwright) | `npm run test:e2e` (see the known limitation in the README) |

Validation results are pasted into the ticket as actual output, not summarised into
"all good". When a command fails, the failure is investigated and classified: a real
defect, a test-only issue, or an environment limitation. All three are reported.

Example from T13: the Playwright suite failed the admin-routing test's "All
consultations" heading assertion (5 s expectation timeout) while the dev server
compiled routes. It reproduced on `main` with no T13 changes and passed 12/12 when the
spec ran alone; reducing the worker count passed twice and failed twice, so it was not
treated as a fix. It is recorded as a pre-existing environmental limitation with the
exact observed runs, not hidden and not "fixed" by weakening the assertion; the
acceptance criterion depending on it was left unticked.

## 6. Diff review and independent code review

Before a commit the complete diff is reviewed:

- make sure only the intended files changed (a documentation ticket must not touch
  application code);
- re-check every factual claim in prose against the code, migrations and configuration;
- look for secrets, debug output, generated files and unrelated formatting churn;
- confirm that no test, policy or constraint was weakened to make something pass.

Tickets that touch security-relevant files (migrations, RLS, auth, API handlers, proxy)
received an additional review round that produced follow-up fixes before merge; those
findings and their resolutions are part of the ticket notes.

## 7. Human approval before commits, PRs and merges

The human stays in control of every irreversible step:

- the assistant stops before each commit and reports the exact files, the validation
  results and the proposed message;
- the human approves or rejects the commit, and decides whether a branch may be pushed
  or a pull request opened;
- merges are human actions. The assistant does not push, open PRs or merge on its own.

## Ownership

The AI produced drafts, ran the commands and reported results; the human set the rules,
approved the plans, reviewed the diffs and owns the outcome. A passing test suite is
evidence, not a guarantee: correctness of a security or data-model decision remains a
human responsibility.
