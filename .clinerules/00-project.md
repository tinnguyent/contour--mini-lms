# Project
Mini-LMS take-home: students book consultations, admins view them read-only.

## Source of truth
- `docs/SPEC.md` is authoritative. `docs/TICKETS.md` defines the current task.
- If the spec is ambiguous, contradicts itself, or blocks you, stop and ask. Do not change the spec silently.

## Stack
Next.js 16 App Router, strict TypeScript, Supabase (`@supabase/supabase-js`, `@supabase/ssr`), Postgres, Zod, shadcn/ui, Tailwind, Vitest, Playwright, pgTAP.
- Cache Components is enabled. Read the bundled Next.js docs before writing pages or Route Handlers.

## Layout
- `app/` pages; `app/api/` Route Handlers (no Server Actions for consultations)
- `lib/services/` business rules; `lib/auth/` `requireUser`, `requireRole`; `lib/schemas/` Zod
- `supabase/migrations/`, `supabase/seed.sql`, `supabase/tests/`; `tests/api`, `tests/e2e`

## Code style
- Handlers stay thin: auth → validate → service → map to response.
- One error shape (API-20) produced by one helper. DB rows are snake_case, API JSON is camelCase, mapped in one place.
- No `any`, no unexplained `!` or `as`. Never hand-edit generated types.
- No new dependency without asking. No features outside the spec (section 1.2).
- The developer is new to Next.js: explain non-obvious Next.js/Supabase choices in one or two sentences.

## Next.js Documentation
- Before implementing Next.js code, consult the relevant bundled documentation in `node_modules/next/dist/docs/`.
- Follow the documentation for the installed Next.js version, not assumptions from previous versions.
- Pay particular attention to Cache Components, Server Components, Route Handlers, and caching behavior when relevant.
- Never cache authenticated or user-specific data across users.
- Do not change Next.js configuration without explaining the reason and getting approval.