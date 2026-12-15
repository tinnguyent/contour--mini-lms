import { ServiceError } from "@/lib/api/error";
import {
  toConsultationJson,
  type ConsultationJson,
} from "@/lib/api/consultations";
import {
  isAlignedTo15Minutes,
  parseIsoWithTimezone,
  type CreateConsultationInput,
} from "@/lib/schemas/consultations";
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
