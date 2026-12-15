import { ServiceError } from "@/lib/api/error";
import {
  toAdminConsultationJson,
  toConsultationJson,
  type AdminConsultationRow,
  type AdminConsultationsPage,
  type ConsultationJson,
  type ConsultationsPage,
  type DisplayStatus,
} from "@/lib/api/consultations";
import {
  isAlignedTo15Minutes,
  parseIsoWithTimezone,
  type CreateConsultationInput,
  type UpdateConsultationAction,
} from "@/lib/schemas/consultations";
import type { Database } from "@/lib/database.types";
import { createClient } from "@/lib/supabase/server";

type DbErrorLike = { code?: string | null };

/**
 * Maps a Supabase/PostgREST error to the public API error contract (API-20).
 *
 * Slot conflicts are NOT inferred here: the create_consultation RPC returns a
 * structured `slot_taken` outcome (API-22a), so a raw 23505 is an unrelated
 * unique violation and maps to a generic internal error. No constraint names or
 * database messages are inspected or returned to the client.
 */
export function mapConsultationDbError(error: DbErrorLike): ServiceError {
  // Lifecycle trigger codes (SEC-10 / migration 20261214000002).
  if (error.code === "CL001") {
    return new ServiceError(
      409,
      "INVALID_STATE",
      "This action is not allowed for the consultation's current status.",
    );
  }

  if (error.code === "CL002") {
    return new ServiceError(
      422,
      "SLOT_IN_PAST",
      "scheduledAt must be in the future.",
    );
  }

  return new ServiceError(500, "INTERNAL_ERROR", "Something went wrong.");
}

/**
 * Creates a consultation for the authenticated student (CONS-01).
 *
 * The API re-checks the time rules before the RPC (SEC-11). The RPC derives
 * student_id from auth.uid() (API-03) and detects slot conflicts on the real
 * insert via the partial slot index (API-22, no check-then-insert). The view is
 * then read back so the server derives `display_status` (DATA-20, DATA-23).
 */
export async function createConsultation(
  input: CreateConsultationInput,
): Promise<ConsultationJson> {
  const scheduledAt = parseIsoWithTimezone(input.scheduledAt);
  if (!scheduledAt) {
    // Already enforced by the schema; kept so the service is safe on its own.
    throw new ServiceError(
      400,
      "VALIDATION_ERROR",
      "scheduledAt must be an ISO 8601 timestamp with an explicit timezone.",
    );
  }

  if (!isAlignedTo15Minutes(scheduledAt)) {
    throw new ServiceError(
      422,
      "SLOT_NOT_ALIGNED",
      "scheduledAt must be aligned to a 15-minute slot.",
    );
  }

  if (scheduledAt.getTime() <= Date.now()) {
    throw new ServiceError(
      422,
      "SLOT_IN_PAST",
      "scheduledAt must be in the future.",
    );
  }

  const supabase = await createClient();

  // The RPC inserts as the authenticated user (SECURITY INVOKER) and derives
  // student_id from auth.uid(). Its ON CONFLICT arbiter is the partial slot
  // index, so a `slot_taken` outcome is provably the slot conflict, while any
  // other unique violation propagates as an error instead (API-22a).
  const { data, error } = await supabase.rpc("create_consultation", {
    p_first_name: input.firstName,
    p_last_name: input.lastName,
    p_reason: input.reason,
    p_scheduled_at: scheduledAt.toISOString(),
  });

  if (error) {
    throw mapConsultationDbError(error);
  }

  const outcome = data?.[0];
  if (!outcome) {
    throw new ServiceError(500, "INTERNAL_ERROR", "Something went wrong.");
  }

  if (outcome.outcome === "slot_taken") {
    throw new ServiceError(
      409,
      "SLOT_TAKEN",
      "You already have a consultation at this time.",
    );
  }

  // consultation_id is populated for `created`; guard so we never proceed with
  // an empty id.
  if (outcome.outcome !== "created" || !outcome.consultation_id) {
    throw new ServiceError(500, "INTERNAL_ERROR", "Something went wrong.");
  }

  const read = await supabase
    .from("consultations_with_status")
    .select("*")
    .eq("id", outcome.consultation_id)
    .single();

  if (read.error) {
    throw mapConsultationDbError(read.error);
  }

  if (!read.data) {
    throw new ServiceError(500, "INTERNAL_ERROR", "Something went wrong.");
  }

  return toConsultationJson(read.data);
}

/** Validated inputs for the T6 list endpoint (API-30..32). */
export type ListConsultationsParams = {
  statuses: DisplayStatus[];
  limit: number;
  offset: number;
};

/**
 * Lists the authenticated student's consultations (STU-01..03, API-30..32).
 *
 * Ownership is enforced twice: an explicit `student_id` filter derived only
 * from the authenticated user (API-03) and the view's RLS policies (SEC-07).
 * The view derives `display_status` (DATA-20), so status filtering happens on
 * that computed column. Rows are ordered `scheduled_at` ascending with `id` as
 * a stable tie-breaker, and `limit + 1` rows are requested so `hasMore` needs
 * no count query (API-31).
 */
export async function listConsultations(
  studentId: string,
  params: ListConsultationsParams,
): Promise<ConsultationsPage> {
  const supabase = await createClient();

  let query = supabase
    .from("consultations_with_status")
    .select("*")
    .eq("student_id", studentId);

  if (params.statuses.length > 0) {
    query = query.in("display_status", params.statuses);
  }

  const { data, error } = await query
    .order("scheduled_at", { ascending: true })
    .order("id", { ascending: true })
    .range(params.offset, params.offset + params.limit);

  if (error) {
    throw mapConsultationDbError(error);
  }

  const rows = data ?? [];
  const hasMore = rows.length > params.limit;
  const page = hasMore ? rows.slice(0, params.limit) : rows;

  return {
    data: page.map((row) => toConsultationJson(row)),
    pagination: { limit: params.limit, offset: params.offset, hasMore },
  };
}

/**
 * Lists every student's consultations for an admin (ADM-01..03, API-30..32).
 *
 * Reads the view for its derived display_status (DATA-20) and embeds the owning
 * student's profile in the same query, so the email comes back without a
 * per-row query (ADM-03, NFR-03). Reuses T6's stable ordering and `limit + 1`
 * hasMore convention. Access is gated by requireRole("admin") in the handler;
 * the view/table RLS admin branch is the database backstop (SEC-06/07).
 */
export async function listAdminConsultations(
  params: ListConsultationsParams,
): Promise<AdminConsultationsPage> {
  const supabase = await createClient();

  let query = supabase
    .from("consultations_with_status")
    .select("*, student:profiles!consultations_student_id_fkey(id, email)");

  if (params.statuses.length > 0) {
    query = query.in("display_status", params.statuses);
  }

  const { data, error } = await query
    .order("scheduled_at", { ascending: true })
    .order("id", { ascending: true })
    .range(params.offset, params.offset + params.limit);

  if (error) {
    throw mapConsultationDbError(error);
  }

  // The generated view type does not model the embedded field; this cast is the
  // single boundary where the PostgREST join shape is asserted.
  const rows = (data ?? []) as unknown as AdminConsultationRow[];
  const hasMore = rows.length > params.limit;
  const page = hasMore ? rows.slice(0, params.limit) : rows;

  return {
    data: page.map((row) => toAdminConsultationJson(row)),
    pagination: { limit: params.limit, offset: params.offset, hasMore },
  };
}

/**
 * Placeholder written for a "complete" transition. The lifecycle trigger
 * overwrites a NULL->non-NULL completed_at with the database clock (DATA-17), so
 * this value is never persisted or returned; it only signals the transition.
 */
const COMPLETE_SENTINEL = new Date(0).toISOString();

/** 409 INVALID_STATE for a transition that section 5 does not allow. */
function invalidState(): never {
  throw new ServiceError(
    409,
    "INVALID_STATE",
    "This action is not allowed for the consultation's current status.",
  );
}

/**
 * Applies one PATCH action to the authenticated student's own consultation
 * (T7: CONS-02..04, API-06/10, SEC-11).
 *
 * Order mirrors the spec: (1) payload time rules before any DB work so the
 * specific 422 codes come from the API; (2) an ownership-scoped read so an
 * unknown/foreign id is a 404; (3) a section-5 transition gate returning
 * INVALID_STATE; (4) the write — reschedule through the reschedule_consultation
 * RPC (structured slot_taken, API-22a), the others as direct updates; (5) a
 * read-back through the view so display_status and trigger-set timestamps are
 * derived by the database.
 */
export async function updateConsultation(
  studentId: string,
  id: string,
  action: UpdateConsultationAction,
): Promise<ConsultationJson> {
  // 1. Reschedule-only time rules, before touching the database (SEC-11).
  let rescheduleIso: string | null = null;
  if (action.type === "reschedule") {
    const parsed = parseIsoWithTimezone(action.scheduledAt);
    if (!parsed) {
      throw new ServiceError(
        400,
        "VALIDATION_ERROR",
        "scheduledAt must be an ISO 8601 timestamp with an explicit timezone.",
      );
    }
    if (!isAlignedTo15Minutes(parsed)) {
      throw new ServiceError(
        422,
        "SLOT_NOT_ALIGNED",
        "scheduledAt must be aligned to a 15-minute slot.",
      );
    }
    if (parsed.getTime() <= Date.now()) {
      throw new ServiceError(
        422,
        "SLOT_IN_PAST",
        "scheduledAt must be in the future.",
      );
    }
    rescheduleIso = parsed.toISOString();
  }

  // A client is only created once the cheap request-level rules have passed.
  const supabase = await createClient();

  // 2. Load the current row, ownership-scoped (API-06, API-03). maybeSingle()
  //    treats "0 rows" as data=null instead of an error, so it maps to 404.
  const { data: current, error: readError } = await supabase
    .from("consultations_with_status")
    .select("*")
    .eq("id", id)
    .eq("student_id", studentId)
    .maybeSingle();

  if (readError) {
    throw mapConsultationDbError(readError);
  }
  if (!current) {
    throw new ServiceError(404, "NOT_FOUND", "Consultation not found.");
  }

  // 3. Section 5 transition gate (SEC-11). "complete" on an already-completed row
  //    is an explicit no-op: return it unchanged with its original timestamp.
  switch (action.type) {
    case "reschedule":
    case "cancel":
      if (current.display_status !== "upcoming") {
        invalidState();
      }
      break;
    case "complete":
      if (current.display_status === "completed") {
        return toConsultationJson(current);
      }
      if (current.display_status !== "past") {
        invalidState();
      }
      break;
    case "uncomplete":
      if (current.display_status !== "completed") {
        invalidState();
      }
      break;
  }

  // 4. Perform the transition.
  if (action.type === "reschedule") {
    // rescheduleIso is set whenever action.type is "reschedule" (step 1).
    if (rescheduleIso === null) {
      throw new ServiceError(500, "INTERNAL_ERROR", "Something went wrong.");
    }
    // The RPC converts only the slot-index unique violation into slot_taken; a
    // non-slot 23505 or a lifecycle error propagates and is mapped below.
    const { data, error } = await supabase.rpc("reschedule_consultation", {
      p_id: id,
      p_scheduled_at: rescheduleIso,
    });
    if (error) {
      throw mapConsultationDbError(error);
    }
    const outcome = data?.[0];
    if (!outcome) {
      throw new ServiceError(500, "INTERNAL_ERROR", "Something went wrong.");
    }
    if (outcome.outcome === "slot_taken") {
      throw new ServiceError(
        409,
        "SLOT_TAKEN",
        "You already have a consultation at this time.",
      );
    }
    if (outcome.outcome === "not_found") {
      throw new ServiceError(404, "NOT_FOUND", "Consultation not found.");
    }
    if (outcome.outcome !== "updated") {
      throw new ServiceError(500, "INTERNAL_ERROR", "Something went wrong.");
    }
  } else if (action.type === "cancel") {
    await applyDirectUpdate(supabase, id, studentId, { status: "cancelled" });
  } else if (action.type === "complete") {
    await applyDirectUpdate(supabase, id, studentId, {
      completed_at: COMPLETE_SENTINEL,
    });
  } else {
    await applyDirectUpdate(supabase, id, studentId, { completed_at: null });
  }

  // 5. Read back through the view so display_status/timestamps come from the DB.
  const { data: updated, error: rereadError } = await supabase
    .from("consultations_with_status")
    .select("*")
    .eq("id", id)
    .eq("student_id", studentId)
    .maybeSingle();

  if (rereadError) {
    throw mapConsultationDbError(rereadError);
  }
  if (!updated) {
    throw new ServiceError(500, "INTERNAL_ERROR", "Something went wrong.");
  }

  return toConsultationJson(updated);
}

/**
 * A direct UPDATE for cancel/complete/uncomplete (no unique conflict is possible
 * on these columns). A 0-row result means the row vanished or ownership changed
 * between the pre-check and the write, so it is a 404 — never a silent 200.
 */
async function applyDirectUpdate(
  supabase: Awaited<ReturnType<typeof createClient>>,
  id: string,
  studentId: string,
  values: Database["public"]["Tables"]["consultations"]["Update"],
): Promise<void> {
  const { data, error } = await supabase
    .from("consultations")
    .update(values)
    .eq("id", id)
    .eq("student_id", studentId)
    .select("id");

  if (error) {
    throw mapConsultationDbError(error);
  }
  if (!data || data.length === 0) {
    throw new ServiceError(404, "NOT_FOUND", "Consultation not found.");
  }
}
