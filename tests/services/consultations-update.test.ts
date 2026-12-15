import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/database.types";
import type { DisplayStatus } from "@/lib/api/consultations";
import type { UpdateConsultationAction } from "@/lib/schemas/consultations";
import { loadEnvLocal } from "../support/load-env";

loadEnvLocal();

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

import { updateConsultation } from "@/lib/services/consultations";
import { createClient as createServerClient } from "@/lib/supabase/server";

type ServerClient = Awaited<ReturnType<typeof createServerClient>>;
type ViewRow = Database["public"]["Views"]["consultations_with_status"]["Row"];

function asServerClient(client: unknown): ServerClient {
  return client as unknown as ServerClient;
}

const STUDENT_ID = "00000000-0000-4000-8000-0000000000a1";
const CONSULTATION_ID = "00000000-0000-4000-8000-000000000101";

const RESCHEDULE: UpdateConsultationAction = {
  type: "reschedule",
  scheduledAt: "2027-12-15T15:00:00Z",
};
const CANCEL: UpdateConsultationAction = { type: "cancel" };
const COMPLETE: UpdateConsultationAction = { type: "complete" };
const UNCOMPLETE: UpdateConsultationAction = { type: "uncomplete" };

function viewRow(
  displayStatus: DisplayStatus,
  overrides: Partial<ViewRow> = {},
): ViewRow {
  return {
    id: CONSULTATION_ID,
    student_id: STUDENT_ID,
    first_name: "Alice",
    last_name: "Nguyen",
    reason: "Course selection",
    scheduled_at: "2027-12-15T14:00:00+00:00",
    status: displayStatus === "cancelled" ? "cancelled" : "scheduled",
    completed_at:
      displayStatus === "completed" ? "2026-12-01T00:00:00+00:00" : null,
    created_at: "2026-12-15T10:00:00+00:00",
    updated_at: "2026-12-15T10:00:00+00:00",
    display_status: displayStatus,
    ...overrides,
  };
}

type DbError = { code?: string; message?: string } | null;
type RpcResult = {
  data: { outcome: string; consultation_id: string | null }[] | null;
  error: DbError;
};
type UpdateResult = { data: { id: string }[] | null; error: DbError };

/**
 * Chainable stand-in for the PostgREST builder used by updateConsultation:
 *   from("consultations_with_status").select().eq().eq().maybeSingle()
 *   from("consultations").update(values).eq().eq().select("id")
 *   rpc("reschedule_consultation", ...)
 * `reads` is consumed in order so the pre-check read and the read-back differ.
 */
function makeClient(config: {
  reads: (ViewRow | null)[];
  readError?: DbError;
  rpc?: RpcResult;
  update?: UpdateResult;
}) {
  let readIdx = 0;
  const rpc = vi.fn(async () => config.rpc ?? { data: [], error: null });

  const viewBuilder: Record<string, unknown> = {};
  viewBuilder.select = vi.fn(() => viewBuilder);
  viewBuilder.eq = vi.fn(() => viewBuilder);
  viewBuilder.maybeSingle = vi.fn(async () => {
    const data =
      config.reads[Math.min(readIdx, config.reads.length - 1)] ?? null;
    readIdx += 1;
    return { data, error: config.readError ?? null };
  });

  const updateBuilder: Record<string, unknown> = {};
  updateBuilder.update = vi.fn(() => updateBuilder);
  updateBuilder.eq = vi.fn(() => updateBuilder);
  updateBuilder.select = vi.fn(
    async () => config.update ?? { data: [], error: null },
  );

  const from = vi.fn((table: string) =>
    table === "consultations_with_status" ? viewBuilder : updateBuilder,
  );

  return {
    client: asServerClient({ from, rpc }),
    from,
    rpc,
    updateBuilder,
    update: updateBuilder.update as ReturnType<typeof vi.fn>,
  };
}

describe("updateConsultation (unit)", () => {
  const mockedCreateClient = vi.mocked(createServerClient);

  beforeEach(() => {
    mockedCreateClient.mockReset();
  });

  it("rejects a misaligned slot before touching the database", async () => {
    await expect(
      updateConsultation(STUDENT_ID, CONSULTATION_ID, {
        type: "reschedule",
        scheduledAt: "2027-12-15T14:07:00Z",
      }),
    ).rejects.toMatchObject({ code: "SLOT_NOT_ALIGNED", status: 422 });
    expect(mockedCreateClient).not.toHaveBeenCalled();
  });

  it("rejects a non-zero-seconds slot before touching the database", async () => {
    await expect(
      updateConsultation(STUDENT_ID, CONSULTATION_ID, {
        type: "reschedule",
        scheduledAt: "2027-12-15T14:00:30Z",
      }),
    ).rejects.toMatchObject({ code: "SLOT_NOT_ALIGNED", status: 422 });
    expect(mockedCreateClient).not.toHaveBeenCalled();
  });

  it("rejects a past slot before touching the database", async () => {
    await expect(
      updateConsultation(STUDENT_ID, CONSULTATION_ID, {
        type: "reschedule",
        scheduledAt: "2000-01-01T00:00:00Z",
      }),
    ).rejects.toMatchObject({ code: "SLOT_IN_PAST", status: 422 });
    expect(mockedCreateClient).not.toHaveBeenCalled();
  });

  it("returns NOT_FOUND when the row is missing or owned by someone else", async () => {
    mockedCreateClient.mockResolvedValue(
      asServerClient(makeClient({ reads: [null] }).client),
    );

    await expect(
      updateConsultation(STUDENT_ID, CONSULTATION_ID, CANCEL),
    ).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
  });

  // section 5: each action x each display status.
  const cases: {
    name: string;
    status: DisplayStatus;
    action: UpdateConsultationAction;
    ok: boolean;
  }[] = [
    { name: "reschedule upcoming", status: "upcoming", action: RESCHEDULE, ok: true },
    { name: "cancel upcoming", status: "upcoming", action: CANCEL, ok: true },
    { name: "complete upcoming", status: "upcoming", action: COMPLETE, ok: false },
    { name: "uncomplete upcoming", status: "upcoming", action: UNCOMPLETE, ok: false },
    { name: "reschedule past", status: "past", action: RESCHEDULE, ok: false },
    { name: "cancel past", status: "past", action: CANCEL, ok: false },
    { name: "complete past", status: "past", action: COMPLETE, ok: true },
    { name: "uncomplete past", status: "past", action: UNCOMPLETE, ok: false },
    { name: "reschedule completed", status: "completed", action: RESCHEDULE, ok: false },
    { name: "cancel completed", status: "completed", action: CANCEL, ok: false },
    { name: "complete completed (no-op)", status: "completed", action: COMPLETE, ok: true },
    { name: "uncomplete completed", status: "completed", action: UNCOMPLETE, ok: true },
    { name: "reschedule cancelled", status: "cancelled", action: RESCHEDULE, ok: false },
    { name: "cancel cancelled", status: "cancelled", action: CANCEL, ok: false },
    { name: "complete cancelled", status: "cancelled", action: COMPLETE, ok: false },
    { name: "uncomplete cancelled", status: "cancelled", action: UNCOMPLETE, ok: false },
  ];

  it.each(cases)("$name", async ({ status, action, ok }) => {
    const current = viewRow(status);
    const fake = makeClient({
      reads: [current, viewRow(status)],
      rpc: { data: [{ outcome: "updated", consultation_id: current.id }], error: null },
      update: { data: [{ id: current.id }], error: null },
    });
    mockedCreateClient.mockResolvedValue(fake.client);

    if (ok) {
      await expect(
        updateConsultation(STUDENT_ID, current.id, action),
      ).resolves.toBeDefined();
    } else {
      await expect(
        updateConsultation(STUDENT_ID, current.id, action),
      ).rejects.toMatchObject({ code: "INVALID_STATE", status: 409 });
      expect(fake.rpc).not.toHaveBeenCalled();
      expect(fake.update).not.toHaveBeenCalled();
    }
  });

  it("does not write on a repeated complete (preserves the original timestamp)", async () => {
    const current = viewRow("completed");
    const fake = makeClient({ reads: [current] });
    mockedCreateClient.mockResolvedValue(fake.client);

    const result = await updateConsultation(STUDENT_ID, current.id, COMPLETE);

    expect(result.completedAt).toBe(current.completed_at);
    expect(result.displayStatus).toBe("completed");
    expect(fake.update).not.toHaveBeenCalled();
    expect(fake.rpc).not.toHaveBeenCalled();
  });


  it("reschedules through the RPC and returns the read-back row", async () => {
    const current = viewRow("upcoming");
    const updated = viewRow("upcoming", {
      scheduled_at: "2027-12-15T15:00:00+00:00",
    });
    const fake = makeClient({
      reads: [current, updated],
      rpc: { data: [{ outcome: "updated", consultation_id: current.id }], error: null },
    });
    mockedCreateClient.mockResolvedValue(fake.client);

    const result = await updateConsultation(
      STUDENT_ID,
      current.id,
      RESCHEDULE,
    );

    expect(result.scheduledAt).toBe("2027-12-15T15:00:00+00:00");
    expect(fake.rpc).toHaveBeenCalledWith("reschedule_consultation", {
      p_id: current.id,
      p_scheduled_at: "2027-12-15T15:00:00.000Z",
    });
  });

  it("maps a slot_taken RPC outcome to SLOT_TAKEN 409", async () => {
    const current = viewRow("upcoming");
    const fake = makeClient({
      reads: [current],
      rpc: { data: [{ outcome: "slot_taken", consultation_id: null }], error: null },
    });
    mockedCreateClient.mockResolvedValue(fake.client);

    await expect(
      updateConsultation(STUDENT_ID, current.id, RESCHEDULE),
    ).rejects.toMatchObject({ code: "SLOT_TAKEN", status: 409 });
  });

  it("maps a not_found RPC outcome to NOT_FOUND 404", async () => {
    const current = viewRow("upcoming");
    const fake = makeClient({
      reads: [current],
      rpc: { data: [{ outcome: "not_found", consultation_id: null }], error: null },
    });
    mockedCreateClient.mockResolvedValue(fake.client);

    await expect(
      updateConsultation(STUDENT_ID, current.id, RESCHEDULE),
    ).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
  });

  it("maps reschedule trigger/unique errors (CL001, CL002, 23505)", async () => {
    const current = viewRow("upcoming");

    for (const [code, expected] of [
      ["CL001", { code: "INVALID_STATE", status: 409 }],
      ["CL002", { code: "SLOT_IN_PAST", status: 422 }],
      // A non-slot unique violation must NOT become SLOT_TAKEN.
      ["23505", { code: "INTERNAL_ERROR", status: 500 }],
    ] as const) {
      const fake = makeClient({
        reads: [current],
        rpc: { data: null, error: { code } },
      });
      mockedCreateClient.mockResolvedValue(fake.client);

      await expect(
        updateConsultation(STUDENT_ID, current.id, RESCHEDULE),
      ).rejects.toMatchObject(expected);
    }
  });

  it("cancels with a direct update and returns the read-back row", async () => {
    const current = viewRow("upcoming");
    const fake = makeClient({
      reads: [current, viewRow("cancelled")],
      update: { data: [{ id: current.id }], error: null },
    });
    mockedCreateClient.mockResolvedValue(fake.client);

    const result = await updateConsultation(STUDENT_ID, current.id, CANCEL);

    expect(result.displayStatus).toBe("cancelled");
    expect(fake.update).toHaveBeenCalledWith({ status: "cancelled" });
    expect(fake.rpc).not.toHaveBeenCalled();
  });

  it("completes a past consultation with a sentinel completed_at (trigger sets the clock)", async () => {
    const current = viewRow("past");
    const fake = makeClient({
      reads: [current, viewRow("completed")],
      update: { data: [{ id: current.id }], error: null },
    });
    mockedCreateClient.mockResolvedValue(fake.client);

    const result = await updateConsultation(STUDENT_ID, current.id, COMPLETE);

    expect(result.displayStatus).toBe("completed");
    expect(fake.update).toHaveBeenCalledWith({
      completed_at: expect.any(String),
    });
  });

  it("uncompletes a completed consultation (completed_at = null)", async () => {
    const current = viewRow("completed");
    const fake = makeClient({
      reads: [current, viewRow("past")],
      update: { data: [{ id: current.id }], error: null },
    });
    mockedCreateClient.mockResolvedValue(fake.client);

    const result = await updateConsultation(STUDENT_ID, current.id, UNCOMPLETE);

    expect(result.displayStatus).toBe("past");
    expect(fake.update).toHaveBeenCalledWith({ completed_at: null });
  });

  it("returns NOT_FOUND when a direct update affects zero rows", async () => {
    const current = viewRow("upcoming");
    const fake = makeClient({
      reads: [current],
      update: { data: [], error: null },
    });
    mockedCreateClient.mockResolvedValue(fake.client);

    await expect(
      updateConsultation(STUDENT_ID, current.id, CANCEL),
    ).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
  });

  it("maps a direct-update lifecycle error (CL001) to INVALID_STATE", async () => {
    const current = viewRow("upcoming");
    const fake = makeClient({
      reads: [current],
      update: { data: null, error: { code: "CL001" } },
    });
    mockedCreateClient.mockResolvedValue(fake.client);

    await expect(
      updateConsultation(STUDENT_ID, current.id, CANCEL),
    ).rejects.toMatchObject({ code: "INVALID_STATE", status: 409 });
  });
});


// --- Integration against the running local Supabase stack --------------------
// Requires `supabase start`, a reset+seeded database, and .env.local with
// NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY and the
// test-only SUPABASE_SECRET_KEY (used only to sweep test rows).

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const SECRET_KEY = process.env.SUPABASE_SECRET_KEY;
const hasIntegrationEnv = Boolean(SUPABASE_URL && PUBLISHABLE_KEY && SECRET_KEY);

const STUDENT_A_EMAIL = "student.a@example.com";
const STUDENT_B_EMAIL = "student.b@example.com";
const PASSWORD = "Password123!";
const PREFIX = "t7-it-";

function requireEnv(value: string | undefined, name: string): string {
  if (!value) {
    throw new Error(
      `Missing ${name}. T7 integration tests need a running local Supabase stack and .env.local.`,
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

async function sweepTestRows(): Promise<void> {
  const admin = createSupabaseClient<Database>(
    requireEnv(SUPABASE_URL, "NEXT_PUBLIC_SUPABASE_URL"),
    requireEnv(SECRET_KEY, "SUPABASE_SECRET_KEY"),
    { auth: { autoRefreshToken: false, persistSession: false } },
  );
  const { error } = await admin
    .from("consultations")
    .delete()
    .like("reason", `${PREFIX}%`);
  if (error) throw error;
}

function alignedFutureIso(daysAhead = 10, jitterSteps = 0): string {
  const base = Date.now() + daysAhead * 86_400_000;
  const aligned = Math.ceil(base / 900_000) * 900_000;
  const jitter = Math.floor(Math.random() * (jitterSteps + 1)) * 900_000;
  return new Date(aligned + jitter).toISOString();
}

/** Create an own upcoming row via the T5 RPC and return its id. */
async function createRow(
  client: AnonClient,
  reason: string,
  scheduledAt: string,
): Promise<string> {
  const { data, error } = await client.rpc("create_consultation", {
    p_first_name: "Alice",
    p_last_name: "Nguyen",
    p_reason: reason,
    p_scheduled_at: scheduledAt,
  });
  if (error) throw error;
  const outcome = data?.[0];
  if (!outcome || outcome.outcome !== "created" || !outcome.consultation_id) {
    throw new Error("create_consultation did not return a created id");
  }
  return outcome.consultation_id;
}

describe.runIf(hasIntegrationEnv)(
  "updateConsultation integration (local Supabase)",
  () => {
    const mockedCreateClient = vi.mocked(createServerClient);

    beforeAll(async () => {
      await sweepTestRows();
    });

    afterAll(async () => {
      await sweepTestRows();
    });

    it("reschedules an own upcoming consultation to a free slot", async () => {
      const { client, userId } = await signedInAs(STUDENT_A_EMAIL);
      const id = await createRow(client, `${PREFIX}resched`, alignedFutureIso(120, 96));
      mockedCreateClient.mockReset();
      mockedCreateClient.mockResolvedValue(asServerClient(client));

      const newSlot = alignedFutureIso(121, 96);
      const result = await updateConsultation(userId, id, {
        type: "reschedule",
        scheduledAt: newSlot,
      });

      expect(new Date(result.scheduledAt).toISOString()).toBe(
        new Date(newSlot).toISOString(),
      );
      expect(result.displayStatus).toBe("upcoming");
    });

    it("cancels an own upcoming consultation, then rejects further changes", async () => {
      const { client, userId } = await signedInAs(STUDENT_A_EMAIL);
      const id = await createRow(client, `${PREFIX}cancel`, alignedFutureIso(122, 96));
      mockedCreateClient.mockReset();
      mockedCreateClient.mockResolvedValue(asServerClient(client));

      const cancelled = await updateConsultation(userId, id, { type: "cancel" });
      expect(cancelled.displayStatus).toBe("cancelled");

      await expect(
        updateConsultation(userId, id, { type: "cancel" }),
      ).rejects.toMatchObject({ code: "INVALID_STATE", status: 409 });
    });

    it("returns SLOT_TAKEN when rescheduling into an own occupied slot", async () => {
      const { client, userId } = await signedInAs(STUDENT_A_EMAIL);
      const occupied = alignedFutureIso(123, 96);
      await createRow(client, `${PREFIX}occ-a`, occupied);
      const idB = await createRow(client, `${PREFIX}occ-b`, alignedFutureIso(124, 96));
      mockedCreateClient.mockReset();
      mockedCreateClient.mockResolvedValue(asServerClient(client));

      await expect(
        updateConsultation(userId, idB, {
          type: "reschedule",
          scheduledAt: occupied,
        }),
      ).rejects.toMatchObject({ code: "SLOT_TAKEN", status: 409 });
    });


    it("returns NOT_FOUND for another student's consultation", async () => {
      const a = await signedInAs(STUDENT_A_EMAIL);
      const b = await signedInAs(STUDENT_B_EMAIL);
      const id = await createRow(a.client, `${PREFIX}own-a`, alignedFutureIso(125, 96));
      mockedCreateClient.mockReset();
      mockedCreateClient.mockResolvedValue(asServerClient(b.client));

      await expect(
        updateConsultation(b.userId, id, { type: "cancel" }),
      ).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
    });

    it("returns NOT_FOUND for an unknown id", async () => {
      const { client, userId } = await signedInAs(STUDENT_A_EMAIL);
      mockedCreateClient.mockReset();
      mockedCreateClient.mockResolvedValue(asServerClient(client));

      await expect(
        updateConsultation(userId, "00000000-0000-4000-8000-0000000009ff", {
          type: "cancel",
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
    });

    it("rejects a past and a misaligned slot with 422", async () => {
      const { client, userId } = await signedInAs(STUDENT_A_EMAIL);
      const id = await createRow(client, `${PREFIX}timing`, alignedFutureIso(126, 96));
      mockedCreateClient.mockReset();
      mockedCreateClient.mockResolvedValue(asServerClient(client));

      await expect(
        updateConsultation(userId, id, {
          type: "reschedule",
          scheduledAt: "2000-01-01T00:00:00Z",
        }),
      ).rejects.toMatchObject({ code: "SLOT_IN_PAST", status: 422 });

      await expect(
        updateConsultation(userId, id, {
          type: "reschedule",
          scheduledAt: "2027-12-15T14:07:00Z",
        }),
      ).rejects.toMatchObject({ code: "SLOT_NOT_ALIGNED", status: 422 });
    });

    it("concurrent reschedules into one slot: exactly one success, one SLOT_TAKEN", async () => {
      const [a1, a2] = await Promise.all([
        signedInAs(STUDENT_A_EMAIL),
        signedInAs(STUDENT_A_EMAIL),
      ]);
      expect(a1.client).not.toBe(a2.client);

      const targetSlot = alignedFutureIso(130, 96);
      const idOne = await createRow(a1.client, `${PREFIX}race-one`, alignedFutureIso(131, 96));
      const idTwo = await createRow(a1.client, `${PREFIX}race-two`, alignedFutureIso(132, 96));

      mockedCreateClient.mockReset();
      mockedCreateClient
        .mockResolvedValueOnce(asServerClient(a1.client))
        .mockResolvedValueOnce(asServerClient(a2.client));

      const results = await Promise.allSettled([
        updateConsultation(a1.userId, idOne, {
          type: "reschedule",
          scheduledAt: targetSlot,
        }),
        updateConsultation(a2.userId, idTwo, {
          type: "reschedule",
          scheduledAt: targetSlot,
        }),
      ]);

      const fulfilled = results.filter(
        (
          r,
        ): r is PromiseFulfilledResult<
          Awaited<ReturnType<typeof updateConsultation>>
        > => r.status === "fulfilled",
      );
      const rejected = results.filter(
        (r): r is PromiseRejectedResult => r.status === "rejected",
      );

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason).toMatchObject({
        code: "SLOT_TAKEN",
        status: 409,
      });

      // Exactly one scheduled row is persisted for the student at the target slot.
      const { data: rows, error } = await a1.client
        .from("consultations")
        .select("id")
        .eq("student_id", a1.userId)
        .eq("scheduled_at", targetSlot)
        .eq("status", "scheduled");
      expect(error).toBeNull();
      expect(rows ?? []).toHaveLength(1);
    });
  },
);

