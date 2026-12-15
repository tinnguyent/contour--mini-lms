import { beforeEach, describe, expect, it, vi } from "vitest";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/database.types";
import { loadEnvLocal } from "../support/load-env";

loadEnvLocal();

// The service builds its own client via the server helper; stub that module so
// unit tests can inject a fake and integration tests can inject real,
// authenticated Supabase clients.
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

import {
  toAdminConsultationJson,
  type AdminConsultationRow,
} from "@/lib/api/consultations";
import { ServiceError } from "@/lib/api/error";
import { listAdminConsultations } from "@/lib/services/consultations";
import { createClient as createServerClient } from "@/lib/supabase/server";

type ServerClient = Awaited<ReturnType<typeof createServerClient>>;
type ViewRow = Database["public"]["Views"]["consultations_with_status"]["Row"];

// Test double: the real SupabaseClient is huge, so only stubbed members are
// used at runtime; cast to the client type for the service signature.
function asServerClient(client: unknown): ServerClient {
  return client as unknown as ServerClient;
}

const STUDENT_A_ID = "00000000-0000-0000-0000-00000000000a";
const STUDENT_B_ID = "00000000-0000-0000-0000-00000000000b";

function adminRow(
  overrides: Partial<AdminConsultationRow> = {},
): AdminConsultationRow {
  // ViewRow fields plus the embedded `student` object PostgREST returns for
  // the consultations_student_id_fkey relationship.
  return {
    id: "00000000-0000-4000-8000-000000000101",
    student_id: STUDENT_A_ID,
    first_name: "Alice",
    last_name: "Nguyen",
    reason: "Course selection",
    scheduled_at: "2027-12-15T14:00:00+00:00",
    status: "scheduled",
    completed_at: null,
    created_at: "2026-12-15T10:00:00+00:00",
    updated_at: "2026-12-15T10:00:00+00:00",
    display_status: "upcoming",
    student: { id: STUDENT_A_ID, email: "student.a@example.com" },
    ...overrides,
  };
}

// A ViewRow is the subset the mapper reads; keep the helper honest about it.
const _viewRowCheck: ViewRow = adminRow();

type ListResult = {
  data: AdminConsultationRow[] | null;
  error: { code?: string } | null;
};

/**
 * A thenable, chainable stand-in for the PostgREST query builder used by
 * listAdminConsultations: from().select()[.in()].order().order().range().
 */
function fakeAdminClient(result: ListResult) {
  const inFilter = vi.fn();
  const order = vi.fn();
  const range = vi.fn();

  const builder = {
    in: inFilter,
    order,
    range,
    then: (
      onFulfilled: (value: ListResult) => unknown,
      onRejected?: (reason: unknown) => unknown,
    ) => Promise.resolve(result).then(onFulfilled, onRejected),
  };

  inFilter.mockReturnValue(builder);
  order.mockReturnValue(builder);
  range.mockReturnValue(builder);

  const select = vi.fn(() => builder);
  const from = vi.fn(() => ({ select }));

  return { from, select, inFilter, order, range };
}

describe("listAdminConsultations (unit)", () => {
  const mockedCreateClient = vi.mocked(createServerClient);

  beforeEach(() => {
    mockedCreateClient.mockReset();
  });

  it("reads the view with one embedded profile select and stably orders", async () => {
    const fake = fakeAdminClient({ data: [], error: null });
    mockedCreateClient.mockResolvedValue(asServerClient(fake));

    await listAdminConsultations({ statuses: [], limit: 20, offset: 0 });

    expect(fake.from).toHaveBeenCalledWith("consultations_with_status");
    expect(fake.select).toHaveBeenCalledWith(
      "*, student:profiles!consultations_student_id_fkey(id, email)",
    );
    // One embedded query for emails: no separate/per-row profiles query.
    expect(fake.inFilter).not.toHaveBeenCalled();
    expect(fake.order).toHaveBeenNthCalledWith(1, "scheduled_at", {
      ascending: true,
    });
    expect(fake.order).toHaveBeenNthCalledWith(2, "id", { ascending: true });
    // range(offset, offset + limit) is inclusive, i.e. limit + 1 rows.
    expect(fake.range).toHaveBeenCalledWith(0, 20);
  });

  it("applies the display_status filter when statuses are provided", async () => {
    const fake = fakeAdminClient({ data: [], error: null });
    mockedCreateClient.mockResolvedValue(asServerClient(fake));

    await listAdminConsultations({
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
      adminRow({ id: "00000000-0000-4000-8000-000000000101" }),
      adminRow({
        id: "00000000-0000-4000-8000-000000000201",
        student_id: STUDENT_B_ID,
        student: { id: STUDENT_B_ID, email: "student.b@example.com" },
      }),
      adminRow({ id: "00000000-0000-4000-8000-000000000103" }),
    ];
    const fake = fakeAdminClient({ data: rows, error: null });
    mockedCreateClient.mockResolvedValue(asServerClient(fake));

    const page = await listAdminConsultations({
      statuses: [],
      limit: 2,
      offset: 0,
    });

    expect(page.pagination).toEqual({ limit: 2, offset: 0, hasMore: true });
    expect(page.data).toHaveLength(2);
    expect(page.data.map((item) => item.id)).toEqual([rows[0].id, rows[1].id]);
    expect(page.data[0].student).toEqual({
      id: STUDENT_A_ID,
      email: "student.a@example.com",
    });
  });

  it("reports hasMore false when at most limit rows are returned", async () => {
    const fake = fakeAdminClient({ data: [adminRow()], error: null });
    mockedCreateClient.mockResolvedValue(asServerClient(fake));

    const page = await listAdminConsultations({
      statuses: [],
      limit: 20,
      offset: 0,
    });

    expect(page.pagination.hasMore).toBe(false);
    expect(page.data).toHaveLength(1);
  });

  it("maps a database error to a ServiceError without leaking details", async () => {
    const fake = fakeAdminClient({ data: null, error: { code: "42501" } });
    mockedCreateClient.mockResolvedValue(asServerClient(fake));

    await expect(
      listAdminConsultations({ statuses: [], limit: 20, offset: 0 }),
    ).rejects.toBeInstanceOf(ServiceError);
  });
});

describe("toAdminConsultationJson (unit)", () => {
  it("maps the consultation fields and attaches the embedded student", () => {
    const json = toAdminConsultationJson(adminRow());

    expect(json).toMatchObject({
      id: "00000000-0000-4000-8000-000000000101",
      firstName: "Alice",
      lastName: "Nguyen",
      reason: "Course selection",
      scheduledAt: "2027-12-15T14:00:00+00:00",
      status: "scheduled",
      completedAt: null,
      displayStatus: "upcoming",
      createdAt: "2026-12-15T10:00:00+00:00",
      student: { id: STUDENT_A_ID, email: "student.a@example.com" },
    });
  });

  it("throws when the embedded profile is missing instead of emitting null", () => {
    expect(() => toAdminConsultationJson(adminRow({ student: null }))).toThrow();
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

const ADMIN_EMAIL = "admin@example.com";
const PASSWORD = "Password123!";

function requireEnv(value: string | undefined, name: string): string {
  if (!value) {
    throw new Error(
      `Missing ${name}. T8 integration tests need a running local Supabase stack and .env.local.`,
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

describe.runIf(hasIntegrationEnv)(
  "listAdminConsultations integration (local Supabase)",
  () => {
    const mockedCreateClient = vi.mocked(createServerClient);

    it("returns the student profile as a single embedded object per row", async () => {
      const admin = await signedInAs(ADMIN_EMAIL);
      mockedCreateClient.mockReset();
      mockedCreateClient.mockResolvedValue(asServerClient(admin.client));

      const page = await listAdminConsultations({
        statuses: [],
        limit: 50,
        offset: 0,
      });

      expect(page.data.length).toBeGreaterThan(0);
      for (const item of page.data) {
        // PostgREST must embed the parent profile as an object, never an array.
        expect(Array.isArray(item.student)).toBe(false);
        expect(typeof item.student.id).toBe("string");
        expect(typeof item.student.email).toBe("string");
        expect(item.student.email).toContain("@");
      }
    });

    it("returns every student's rows with the matching profile email, ordered", async () => {
      const admin = await signedInAs(ADMIN_EMAIL);
      mockedCreateClient.mockReset();
      mockedCreateClient.mockResolvedValue(asServerClient(admin.client));

      const { data: profiles, error: profilesError } = await admin.client
        .from("profiles")
        .select("id, email");
      if (profilesError) throw profilesError;
      const emailByStudent = new Map(
        (profiles ?? []).map((profile) => [profile.id, profile.email]),
      );

      const page = await listAdminConsultations({
        statuses: [],
        limit: 50,
        offset: 0,
      });

      expect(page.data.length).toBeGreaterThan(0);
      const studentIds = new Set(page.data.map((item) => item.student.id));
      expect(studentIds).toEqual(new Set([STUDENT_A_ID, STUDENT_B_ID]));

      for (const item of page.data) {
        expect(item.student.email).toBe(emailByStudent.get(item.student.id));
      }

      const times = page.data.map((item) => Date.parse(item.scheduledAt));
      expect(times).toEqual([...times].sort((x, y) => x - y));
    });

    it("filters by display status (upcoming,cancelled)", async () => {
      const admin = await signedInAs(ADMIN_EMAIL);
      mockedCreateClient.mockReset();
      mockedCreateClient.mockResolvedValue(asServerClient(admin.client));

      const page = await listAdminConsultations({
        statuses: ["upcoming", "cancelled"],
        limit: 50,
        offset: 0,
      });

      expect(page.data.length).toBeGreaterThan(0);
      for (const item of page.data) {
        expect(["upcoming", "cancelled"]).toContain(item.displayStatus);
      }
      const ids = page.data.map((item) => item.id);
      // Seed guarantees a cancelled row for student A and excludes past rows.
      expect(ids).toContain("00000000-0000-4000-8000-000000000104");
      expect(ids).not.toContain("00000000-0000-4000-8000-000000000102");
    });

    it("uses limit + 1 for hasMore and returns an empty page past the end", async () => {
      const admin = await signedInAs(ADMIN_EMAIL);
      mockedCreateClient.mockReset();
      mockedCreateClient.mockResolvedValue(asServerClient(admin.client));

      const first = await listAdminConsultations({
        statuses: [],
        limit: 1,
        offset: 0,
      });
      expect(first.data).toHaveLength(1);
      // Seed has more than one consultation across the two students.
      expect(first.pagination.hasMore).toBe(true);

      const past = await listAdminConsultations({
        statuses: [],
        limit: 20,
        offset: 1000,
      });
      expect(past.data).toHaveLength(0);
      expect(past.pagination.hasMore).toBe(false);
    });
  },
);
