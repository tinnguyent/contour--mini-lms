import { beforeEach, describe, expect, it, vi } from "vitest";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/database.types";
import { loadEnvLocal } from "../support/load-env";

loadEnvLocal();

// The service builds its own client via the server helper; stub that module so
// unit tests can inject a fake and integration tests can inject real,
// authenticated Supabase clients.
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

import { ServiceError } from "@/lib/api/error";
import { listConsultations } from "@/lib/services/consultations";
import { createClient as createServerClient } from "@/lib/supabase/server";

type ServerClient = Awaited<ReturnType<typeof createServerClient>>;
type ViewRow = Database["public"]["Views"]["consultations_with_status"]["Row"];

// Test double: the real SupabaseClient is huge, so only stubbed members are
// used at runtime; cast to the client type for the service signature.
function asServerClient(client: unknown): ServerClient {
  return client as unknown as ServerClient;
}

const STUDENT_ID = "00000000-0000-4000-8000-0000000000a1";

function viewRow(overrides: Partial<ViewRow> = {}): ViewRow {
  return {
    id: "00000000-0000-4000-8000-000000000101",
    student_id: STUDENT_ID,
    first_name: "Alice",
    last_name: "Nguyen",
    reason: "Course selection",
    scheduled_at: "2027-12-15T14:00:00+00:00",
    status: "scheduled",
    completed_at: null,
    created_at: "2026-12-15T10:00:00+00:00",
    updated_at: "2026-12-15T10:00:00+00:00",
    display_status: "upcoming",
    ...overrides,
  };
}

type ListResult = { data: ViewRow[] | null; error: { code?: string } | null };

/**
 * A thenable, chainable stand-in for the PostgREST query builder used by
 * listConsultations: from().select().eq()[.in()].order().order().range().
 */
function fakeListClient(result: ListResult) {
  const eq = vi.fn();
  const inFilter = vi.fn();
  const order = vi.fn();
  const range = vi.fn();

  const builder = {
    eq,
    in: inFilter,
    order,
    range,
    then: (
      onFulfilled: (value: ListResult) => unknown,
      onRejected?: (reason: unknown) => unknown,
    ) => Promise.resolve(result).then(onFulfilled, onRejected),
  };

  eq.mockReturnValue(builder);
  inFilter.mockReturnValue(builder);
  order.mockReturnValue(builder);
  range.mockReturnValue(builder);

  const select = vi.fn(() => builder);
  const from = vi.fn(() => ({ select }));

  return { from, select, eq, inFilter, order, range };
}

describe("listConsultations (unit)", () => {
  const mockedCreateClient = vi.mocked(createServerClient);

  beforeEach(() => {
    mockedCreateClient.mockReset();
  });

  it("filters by the authenticated student, orders stably and fetches limit + 1", async () => {
    const fake = fakeListClient({ data: [], error: null });
    mockedCreateClient.mockResolvedValue(asServerClient(fake));

    await listConsultations(STUDENT_ID, {
      statuses: [],
      limit: 20,
      offset: 0,
    });

    expect(fake.from).toHaveBeenCalledWith("consultations_with_status");
    expect(fake.select).toHaveBeenCalledWith("*");
    expect(fake.eq).toHaveBeenCalledWith("student_id", STUDENT_ID);
    expect(fake.inFilter).not.toHaveBeenCalled();
    expect(fake.order).toHaveBeenNthCalledWith(1, "scheduled_at", {
      ascending: true,
    });
    expect(fake.order).toHaveBeenNthCalledWith(2, "id", { ascending: true });
    // range(offset, offset + limit) is inclusive, i.e. limit + 1 rows.
    expect(fake.range).toHaveBeenCalledWith(0, 20);
  });

  it("applies the display_status filter when statuses are provided", async () => {
    const fake = fakeListClient({ data: [], error: null });
    mockedCreateClient.mockResolvedValue(asServerClient(fake));

    await listConsultations(STUDENT_ID, {
      statuses: ["upcoming", "cancelled"],
      limit: 10,
      offset: 5,
    });

    expect(fake.inFilter).toHaveBeenCalledWith("display_status", [
      "upcoming",
      "cancelled",
    ]);
    expect(fake.range).toHaveBeenCalledWith(5, 15);
  });

  it("computes hasMore from limit + 1 and trims the extra row", async () => {
    const rows = [
      viewRow({ id: "00000000-0000-4000-8000-000000000101" }),
      viewRow({ id: "00000000-0000-4000-8000-000000000102" }),
      viewRow({ id: "00000000-0000-4000-8000-000000000103" }),
    ];
    const fake = fakeListClient({ data: rows, error: null });
    mockedCreateClient.mockResolvedValue(asServerClient(fake));

    const page = await listConsultations(STUDENT_ID, {
      statuses: [],
      limit: 2,
      offset: 0,
    });

    expect(page.pagination).toEqual({ limit: 2, offset: 0, hasMore: true });
    expect(page.data).toHaveLength(2);
    expect(page.data.map((item) => item.id)).toEqual([rows[0].id, rows[1].id]);
  });

  it("reports hasMore false when at most limit rows are returned", async () => {
    const fake = fakeListClient({ data: [viewRow()], error: null });
    mockedCreateClient.mockResolvedValue(asServerClient(fake));

    const page = await listConsultations(STUDENT_ID, {
      statuses: [],
      limit: 20,
      offset: 0,
    });

    expect(page.pagination.hasMore).toBe(false);
    expect(page.data).toHaveLength(1);
  });

  it("maps a database error to a ServiceError without leaking details", async () => {
    const fake = fakeListClient({ data: null, error: { code: "42501" } });
    mockedCreateClient.mockResolvedValue(asServerClient(fake));

    await expect(
      listConsultations(STUDENT_ID, { statuses: [], limit: 20, offset: 0 }),
    ).rejects.toBeInstanceOf(ServiceError);
  });
});

// --- Integration against the running local Supabase stack --------------------
// Requires `supabase start`, a reset+seeded database, and .env.local with
// NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY and the
// test-only SUPABASE_SECRET_KEY (used only as the integration gate here).

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const SECRET_KEY = process.env.SUPABASE_SECRET_KEY;
const hasIntegrationEnv = Boolean(
  SUPABASE_URL && PUBLISHABLE_KEY && SECRET_KEY,
);

const STUDENT_A_EMAIL = "student.a@example.com";
const STUDENT_B_EMAIL = "student.b@example.com";
const PASSWORD = "Password123!";

function requireEnv(value: string | undefined, name: string): string {
  if (!value) {
    throw new Error(
      `Missing ${name}. T6 integration tests need a running local Supabase stack and .env.local.`,
    );
  }
  return value;
}

function anonClient() {
  return createSupabaseClient<Database>(
    requireEnv(SUPABASE_URL, "NEXT_PUBLIC_SUPABASE_URL"),
    requireEnv(PUBLISHABLE_KEY, "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"),
    { auth: { autoRefreshToken: false, persistSession: false } },
  );
}

type AnonClient = ReturnType<typeof anonClient>;

async function signedInAs(email: string) {
  const client = anonClient();
  const { error } = await client.auth.signInWithPassword({
    email,
    password: PASSWORD,
  });
  if (error) throw error;

  const { data } = await client.auth.getUser();
  if (!data.user) throw new Error("sign-in did not yield a user");
  return { client, userId: data.user.id };
}

async function ownConsultationIds(
  client: AnonClient,
  userId: string,
): Promise<string[]> {
  const { data, error } = await client
    .from("consultations_with_status")
    .select("id")
    .eq("student_id", userId);
  if (error) throw error;
  return (data ?? []).map((row) => row.id);
}

describe.runIf(hasIntegrationEnv)(
  "listConsultations integration (local Supabase)",
  () => {
    const mockedCreateClient = vi.mocked(createServerClient);

    it("returns only the caller's rows ordered by scheduled_at ascending", async () => {
      const a = await signedInAs(STUDENT_A_EMAIL);
      const b = await signedInAs(STUDENT_B_EMAIL);
      mockedCreateClient.mockReset();
      mockedCreateClient.mockResolvedValue(asServerClient(a.client));

      const page = await listConsultations(a.userId, {
        statuses: [],
        limit: 50,
        offset: 0,
      });

      const aliceIds = new Set(await ownConsultationIds(a.client, a.userId));
      const bobIds = new Set(await ownConsultationIds(b.client, b.userId));

      expect(page.data.length).toBeGreaterThan(0);
      for (const item of page.data) {
        expect(aliceIds.has(item.id)).toBe(true);
        expect(bobIds.has(item.id)).toBe(false);
      }

      const times = page.data.map((item) => Date.parse(item.scheduledAt));
      expect(times).toEqual([...times].sort((x, y) => x - y));
    });

    it("filters by display status (upcoming,cancelled)", async () => {
      const a = await signedInAs(STUDENT_A_EMAIL);
      mockedCreateClient.mockReset();
      mockedCreateClient.mockResolvedValue(asServerClient(a.client));

      const page = await listConsultations(a.userId, {
        statuses: ["upcoming", "cancelled"],
        limit: 50,
        offset: 0,
      });

      expect(page.data.length).toBeGreaterThan(0);
      for (const item of page.data) {
        expect(["upcoming", "cancelled"]).toContain(item.displayStatus);
      }
      // Seed guarantees a cancelled consultation for student A.
      expect(page.data.map((item) => item.id)).toContain(
        "00000000-0000-4000-8000-000000000104",
      );
    });

    it("uses limit + 1 for hasMore and returns an empty page past the end", async () => {
      const a = await signedInAs(STUDENT_A_EMAIL);
      mockedCreateClient.mockReset();
      mockedCreateClient.mockResolvedValue(asServerClient(a.client));

      const first = await listConsultations(a.userId, {
        statuses: [],
        limit: 1,
        offset: 0,
      });
      expect(first.data).toHaveLength(1);
      // Seed has more than one consultation for student A.
      expect(first.pagination.hasMore).toBe(true);

      const past = await listConsultations(a.userId, {
        statuses: [],
        limit: 20,
        offset: 1000,
      });
      expect(past.data).toHaveLength(0);
      expect(past.pagination.hasMore).toBe(false);
    });
  },
);

