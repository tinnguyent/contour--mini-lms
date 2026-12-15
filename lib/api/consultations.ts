import type { Database } from "@/lib/database.types";

type ConsultationViewRow =
  Database["public"]["Views"]["consultations_with_status"]["Row"];

export type DisplayStatus = "upcoming" | "past" | "completed" | "cancelled";

const DISPLAY_STATUSES: readonly DisplayStatus[] = [
  "upcoming",
  "past",
  "completed",
  "cancelled",
];
const DISPLAY_STATUS_SET: ReadonlySet<string> = new Set<string>(
  DISPLAY_STATUSES,
);

export function isDisplayStatus(value: string | null): value is DisplayStatus {
  return value !== null && DISPLAY_STATUS_SET.has(value);
}

/** The API-11 consultation object (camelCase, UTC ISO 8601 timestamps). */
export type ConsultationJson = {
  id: string;
  firstName: string;
  lastName: string;
  reason: string;
  scheduledAt: string;
  status: "scheduled" | "cancelled";
  completedAt: string | null;
  displayStatus: DisplayStatus;
  createdAt: string;
};

/** API-31 pagination metadata returned by the list endpoints. */
export type Pagination = {
  limit: number;
  offset: number;
  hasMore: boolean;
};

/** API-31 list envelope: `{ data: [...], pagination: { ... } }`. */
export type ConsultationsPage = {
  data: ConsultationJson[];
  pagination: Pagination;
};

/**
 * The single snake_case (database) -> camelCase (API-11) mapper. The generated
 * view type marks `display_status` as nullable even though DATA-20 always yields
 * one of four values; it is narrowed here instead of scattering non-null
 * assertions throughout the code.
 */
export function toConsultationJson(row: ConsultationViewRow): ConsultationJson {
  if (!isDisplayStatus(row.display_status)) {
    // Unreachable under DATA-20. Surfaced as a generic server error, never leaked.
    throw new Error("Unexpected consultation display_status");
  }

  return {
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    reason: row.reason,
    scheduledAt: row.scheduled_at,
    status: row.status,
    completedAt: row.completed_at,
    displayStatus: row.display_status,
    createdAt: row.created_at,
  };
}

/** The API-11 admin item: a student consultation plus the owning student. */
export type AdminConsultationJson = ConsultationJson & {
  student: { id: string; email: string };
};

/** API-31 list envelope for the admin list endpoint. */
export type AdminConsultationsPage = {
  data: AdminConsultationJson[];
  pagination: Pagination;
};

/**
 * A consultations_with_status row plus the `profiles` row PostgREST embeds for
 * the consultations_student_id_fkey relationship. The generated view Row type
 * does not model the embedded field, so it is declared here in one place. The
 * embed is a to-one relationship, so `student` is a single object (or null when
 * the referenced profile is missing, which the FK makes impossible).
 */
export type AdminConsultationRow = ConsultationViewRow & {
  student: { id: string; email: string } | null;
};

/**
 * Maps an admin list row to API-11: the shared consultation fields plus the
 * owning student's `{ id, email }` (email from profiles, ADM-03). A missing
 * profile is a data-integrity failure surfaced as a generic 500, never a
 * `student: null`. No non-null assertions: the guard narrows the embed.
 */
export function toAdminConsultationJson(
  row: AdminConsultationRow,
): AdminConsultationJson {
  const consultation = toConsultationJson(row);
  if (!row.student || !row.student.id || !row.student.email) {
    // Unreachable under the consultations_student_id_fkey foreign key.
    throw new Error("Consultation is missing its student profile");
  }
  return {
    ...consultation,
    student: { id: row.student.id, email: row.student.email },
  };
}
