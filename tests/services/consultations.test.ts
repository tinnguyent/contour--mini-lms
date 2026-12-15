import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/database.types";
import { loadEnvLocal } from "../support/load-env";

loadEnvLocal();

// The service builds its own client via the server helper; stub that module so
// unit tests can inject a fake and integration tests can inject real,
// authenticated Supabase clients.
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

import { ServiceError } from "@/lib/api/error";
import { isDisplayStatus, toConsultationJson } from "@/lib/api/consultations";
import type { CreateConsultationInput } from "@/lib/schemas/consultations";
import {
  createConsultation,
  mapConsultationDbError,
} from "@/lib/services/consultations";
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

// A future, 15-minute-aligned timestamp. Jitter (whole 15-minute steps) keeps
// repeated integration runs off previously used slots without breaking
// alignment.
function alignedFutureIso(daysAhead = 10, jitterSteps = 0): string {
  const base = Date.now() + daysAhead * 86_400_000;
  const aligned = Math.ceil(base / 900_000) * 900_000;
  const jitter = Math.floor(Math.random() * (jitterSteps + 1)) * 900_000;
  return new Date(aligned + jitter).toISOString();
}

function input(
  overrides: Partial<CreateConsultationInput> = {},
): CreateConsultationInput {
  return {
    firstName: "Alice",
    lastName: "Nguyen",
    reason: "Course selection",
    scheduledAt: alignedFutureIso(),
    ...overrides,
  };
}

interface FakeResults {
  rpc: {
    data: { outcome: string; consultation_id: string | null }[] | null;
    error: { code?: string } | null;
  };
  read: {
    data: ViewRow | null;
    error: { code?: string } | null;
  };
}

function fakeClient(results: FakeResults) {
  const rpc = vi.fn().mockResolvedValue(results.rpc);
  const from = vi.fn(() => ({
    select: () => ({ eq: () => ({ single: async () => results.read }) }),
  }));
  return { rpc, from };
}

describe("toConsultationJson (API-11 mapper)", () => {
  it("maps snake_case to camelCase and omits internal columns", () => {
    expect(toConsultationJson(viewRow())).toEqual({
      id: "00000000-0000-4000-8000-000000000101",
      firstName: "Alice",
      lastName: "Nguyen",
      reason: "Course selection",
      scheduledAt: "2027-12-15T14:00:00+00:00",
      status: "scheduled",
      completedAt: null,
      displayStatus: "upcoming",
      createdAt: "2026-12-15T10:00:00+00:00",
    });
  });

  it("passes through every display status", () => {
    for (const displayStatus of [
      "upcoming",
      "past",
      "completed",
      "cancelled",
    ] as const) {
      expect(
        toConsultationJson(viewRow({ display_status: displayStatus }))
          .displayStatus,
      ).toBe(displayStatus);
    }
  });

  it("throws on an impossible null display_status instead of leaking", () => {
    expect(() =>
      toConsultationJson(viewRow({ display_status: null })),
    ).toThrow();
  });

  it("isDisplayStatus narrows only the four known values", () => {
    expect(isDisplayStatus("upcoming")).toBe(true);
    expect(isDisplayStatus("bogus")).toBe(false);
    expect(isDisplayStatus(null)).toBe(false);
  });
});

describe("mapConsultationDbError", () => {
  it("maps trigger CL001 to INVALID_STATE", () => {
    const error = mapConsultationDbError({ code: "CL001" });
    expect(error).toBeInstanceOf(ServiceError);
    expect(error.status).toBe(409);
    expect(error.code).toBe("INVALID_STATE");
  });

  it("maps trigger CL002 to SLOT_IN_PAST", () => {
    const error = mapConsultationDbError({ code: "CL002" });
    expect(error.status).toBe(422);
    expect(error.code).toBe("SLOT_IN_PAST");
  });

  it("maps an unrelated 23505 to INTERNAL_ERROR, never SLOT_TAKEN", () => {
    const error = mapConsultationDbError({ code: "23505" });
    expect(error.code).toBe("INTERNAL_ERROR");
    expect(error.status).toBe(500);
  });

  it("maps any other error (e.g. 42501) to a generic INTERNAL_ERROR", () => {
    const error = mapConsultationDbError({ code: "42501" });
    expect(error.code).toBe("INTERNAL_ERROR");
    expect(error.message).toBe("Something went wrong.");
    expect(error.message).not.toContain("consultations");
  });
});

describe("createConsultation (unit)", () => {
  const mockedCreateClient = vi.mocked(createServerClient);

  beforeEach(() => {
    mockedCreateClient.mockReset();
  });

  it("rejects a misaligned slot without calling the database", async () => {
    await expect(
      createConsultation(input({ scheduledAt: "2027-12-15T14:07:00Z" })),
    ).rejects.toMatchObject({ code: "SLOT_NOT_ALIGNED", status: 422 });
    expect(mockedCreateClient).not.toHaveBeenCalled();
  });

  it("rejects a non-zero-seconds slot without calling the database", async () => {
    await expect(
      createConsultation(input({ scheduledAt: "2027-12-15T14:00:30Z" })),
    ).rejects.toMatchObject({ code: "SLOT_NOT_ALIGNED", status: 422 });
    expect(mockedCreateClient).not.toHaveBeenCalled();
  });

  it("rejects a past slot without calling the database", async () => {
    await expect(
      createConsultation(input({ scheduledAt: "2000-01-01T00:00:00Z" })),
    ).rejects.toMatchObject({ code: "SLOT_IN_PAST", status: 422 });
    expect(mockedCreateClient).not.toHaveBeenCalled();
  });

  it("calls the RPC and returns the created consultation", async () => {
    const row = viewRow();
    const fake = fakeClient({
      rpc: {
        data: [{ outcome: "created", consultation_id: row.id }],
        error: null,
      },
      read: { data: row, error: null },
    });
    mockedCreateClient.mockResolvedValue(asServerClient(fake));

    await expect(createConsultation(input())).resolves.toMatchObject({
      id: row.id,
      firstName: "Alice",
      displayStatus: "upcoming",
    });
    expect(fake.rpc).toHaveBeenCalledWith(
      "create_consultation",
      expect.objectContaining({
        p_first_name: "Alice",
        p_last_name: "Nguyen",
        p_reason: "Course selection",
      }),
    );
  });

  it("maps the structured slot_taken outcome to SLOT_TAKEN", async () => {
    const fake = fakeClient({
      rpc: {
        data: [{ outcome: "slot_taken", consultation_id: null }],
        error: null,
      },
      read: { data: null, error: null },
    });
    mockedCreateClient.mockResolvedValue(asServerClient(fake));

    await expect(createConsultation(input())).rejects.toMatchObject({
      code: "SLOT_TAKEN",
      status: 409,
    });
  });

  it("maps an unrelated 23505 RPC error to INTERNAL_ERROR", async () => {
    const fake = fakeClient({
      rpc: { data: null, error: { code: "23505" } },
      read: { data: null, error: null },
    });
    mockedCreateClient.mockResolvedValue(asServerClient(fake));

    await expect(createConsultation(input())).rejects.toMatchObject({
      code: "INTERNAL_ERROR",
      status: 500,
    });
  });

  it("maps a RPC CL002 error to SLOT_IN_PAST", async () => {
    const fake = fakeClient({
      rpc: { data: null, error: { code: "CL002" } },
      read: { data: null, error: null },
    });
    mockedCreateClient.mockResolvedValue(asServerClient(fake));

    await expect(createConsultation(input())).rejects.toMatchObject({
      code: "SLOT_IN_PAST",
      status: 422,
    });
  });

  it("maps an empty RPC result to INTERNAL_ERROR", async () => {
    const fake = fakeClient({
      rpc: { data: [], error: null },
      read: { data: null, error: null },
    });
    mockedCreateClient.mockResolvedValue(asServerClient(fake));

    await expect(createConsultation(input())).rejects.toMatchObject({
      code: "INTERNAL_ERROR",
      status: 500,
    });
  });

  it("maps a created outcome without an id to INTERNAL_ERROR", async () => {
    const fake = fakeClient({
      rpc: {
        data: [{ outcome: "created", consultation_id: null }],
        error: null,
      },
      read: { data: null, error: null },
    });
    mockedCreateClient.mockResolvedValue(asServerClient(fake));

    await expect(createConsultation(input())).rejects.toMatchObject({
      code: "INTERNAL_ERROR",
      status: 500,
    });
  });
});

// --- Integration against the running local Supabase stack --------------------
// Requires `supabase start`, a reset+seeded database, and .env.local with
// NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY and the
// test-only SUPABASE_SECRET_KEY (used only for cleanup, never in app code).

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const SECRET_KEY = process.env.SUPABASE_SECRET_KEY;
const hasIntegrationEnv = Boolean(
  SUPABASE_URL && PUBLISHABLE_KEY && SECRET_KEY,
);

const STUDENT_EMAIL = "student.a@example.com";
const STUDENT_B_EMAIL = "student.b@example.com";
const ADMIN_EMAIL = "admin@example.com";
const PASSWORD = "Password123!";
const REASON_PREFIX = "t5-it-";

function requireEnv(value: string | undefined, name: string): string {
  if (!value) {
    throw new Error(
      `Missing ${name}. T5 integration tests need a running local Supabase stack and .env.local.`,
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

async function sweepTestConsultations(): Promise<void> {
  const admin = createSupabaseClient<Database>(
    requireEnv(SUPABASE_URL, "NEXT_PUBLIC_SUPABASE_URL"),
    requireEnv(SECRET_KEY, "SUPABASE_SECRET_KEY"),
    { auth: { autoRefreshToken: false, persistSession: false } },
  );
  const { error } = await admin
    .from("consultations")
    .delete()
    .like("reason", `${REASON_PREFIX}%`);
  if (error) throw error;
}

describe.runIf(hasIntegrationEnv)(
  "createConsultation integration (local Supabase)",
  () => {
    const mockedCreateClient = vi.mocked(createServerClient);

    beforeAll(async () => {
      await sweepTestConsultations();
    });

    afterAll(async () => {
      await sweepTestConsultations();
    });

    it("creates a consultation owned by the caller (API-11 shape)", async () => {
      const { client, userId } = await signedInAs(STUDENT_EMAIL);
      mockedCreateClient.mockReset();
      mockedCreateClient.mockResolvedValue(asServerClient(client));

      const scheduledAt = alignedFutureIso(30, 96);
      const created = await createConsultation({
        firstName: "Alice",
        lastName: "Nguyen",
        reason: `${REASON_PREFIX}single`,
        scheduledAt,
      });

      expect(created.id).toMatch(/^[0-9a-f]{8}-[0-9a-f-]{27}$/i);
      expect(created).toMatchObject({
        firstName: "Alice",
        lastName: "Nguyen",
        status: "scheduled",
        completedAt: null,
        displayStatus: "upcoming",
      });
      expect(new Date(created.scheduledAt).toISOString()).toBe(
        new Date(scheduledAt).toISOString(),
      );

      // student_id is derived from auth.uid(): the caller owns the new row.
      const { data: row, error } = await client
        .from("consultations")
        .select("student_id")
        .eq("id", created.id)
        .single();
      expect(error).toBeNull();
      expect(row?.student_id).toBe(userId);
    });

    it("returns SLOT_TAKEN for a duplicate slot by the same student", async () => {
      const { client } = await signedInAs(STUDENT_EMAIL);
      mockedCreateClient.mockReset();
      mockedCreateClient.mockResolvedValue(asServerClient(client));

      const scheduledAt = alignedFutureIso(45, 96);
      await createConsultation({
        firstName: "Alice",
        lastName: "Nguyen",
        reason: `${REASON_PREFIX}dup-a`,
        scheduledAt,
      });

      await expect(
        createConsultation({
          firstName: "Alice",
          lastName: "Nguyen",
          reason: `${REASON_PREFIX}dup-b`,
          scheduledAt,
        }),
      ).rejects.toMatchObject({ code: "SLOT_TAKEN", status: 409 });
    });

    it("allows different students to book the same slot", async () => {
      const a = await signedInAs(STUDENT_EMAIL);
      const b = await signedInAs(STUDENT_B_EMAIL);
      mockedCreateClient.mockReset();
      mockedCreateClient
        .mockResolvedValueOnce(asServerClient(a.client))
        .mockResolvedValueOnce(asServerClient(b.client));

      const scheduledAt = alignedFutureIso(55, 96);
      const first = await createConsultation({
        firstName: "Alice",
        lastName: "Nguyen",
        reason: `${REASON_PREFIX}shared-a`,
        scheduledAt,
      });
      const second = await createConsultation({
        firstName: "Bob",
        lastName: "Tran",
        reason: `${REASON_PREFIX}shared-b`,
        scheduledAt,
      });

      expect(first.id).not.toBe(second.id);
    });

    it("forbids an admin from creating through the RPC (RLS 42501)", async () => {
      const { client } = await signedInAs(ADMIN_EMAIL);
      const { error } = await client.rpc("create_consultation", {
        p_first_name: "Ada",
        p_last_name: "Admin",
        p_reason: `${REASON_PREFIX}admin`,
        p_scheduled_at: alignedFutureIso(65, 96),
      });
      expect(error).not.toBeNull();
      expect(error?.code).toBe("42501");
    });

    it("forbids anonymous callers from executing the RPC (42501)", async () => {
      const anon = anonClient();
      const { error } = await anon.rpc("create_consultation", {
        p_first_name: "Anon",
        p_last_name: "Caller",
        p_reason: `${REASON_PREFIX}anon`,
        p_scheduled_at: alignedFutureIso(75, 96),
      });
      expect(error).not.toBeNull();
      expect(error?.code).toBe("42501");
    });

    it("concurrent requests for one slot: exactly one success, one SLOT_TAKEN (NFR-04)", async () => {
      const [first, second] = await Promise.all([
        signedInAs(STUDENT_EMAIL),
        signedInAs(STUDENT_EMAIL),
      ]);
      expect(first.client).not.toBe(second.client);

      mockedCreateClient.mockReset();
      mockedCreateClient
        .mockResolvedValueOnce(asServerClient(first.client))
        .mockResolvedValueOnce(asServerClient(second.client));

      const scheduledAt = alignedFutureIso(85, 96);
      const sharedInput: CreateConsultationInput = {
        firstName: "Alice",
        lastName: "Nguyen",
        reason: `${REASON_PREFIX}race`,
        scheduledAt,
      };

      const results = await Promise.allSettled([
        createConsultation({ ...sharedInput }),
        createConsultation({ ...sharedInput }),
      ]);

      const fulfilled = results.filter(
        (
          result,
        ): result is PromiseFulfilledResult<
          Awaited<ReturnType<typeof createConsultation>>
        > => result.status === "fulfilled",
      );
      const rejected = results.filter(
        (result): result is PromiseRejectedResult =>
          result.status === "rejected",
      );

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(fulfilled[0].value).toMatchObject({
        status: "scheduled",
        displayStatus: "upcoming",
      });
      expect(new Date(fulfilled[0].value.scheduledAt).toISOString()).toBe(
        new Date(scheduledAt).toISOString(),
      );

      const loser = rejected[0].reason;
      expect(loser).toBeInstanceOf(ServiceError);
      if (!(loser instanceof ServiceError)) {
        throw new Error("expected the losing request to throw a ServiceError");
      }
      expect(loser.code).toBe("SLOT_TAKEN");
      expect(loser.status).toBe(409);

      // Exactly one scheduled row was persisted for that (student, slot).
      const { data: rows, error: rowsError } = await first.client
        .from("consultations")
        .select("id")
        .eq("student_id", first.userId)
        .eq("scheduled_at", scheduledAt)
        .eq("status", "scheduled");
      expect(rowsError).toBeNull();
      expect(rows ?? []).toHaveLength(1);
    });
  },
);