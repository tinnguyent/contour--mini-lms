import { errorResponse, ServiceError } from "@/lib/api/error";
import { requireRole } from "@/lib/auth/require-role";
import { requireUser } from "@/lib/auth/require-user";
import { updateConsultationSchema, UUID_SYNTAX } from "@/lib/schemas/consultations";
import { updateConsultation } from "@/lib/services/consultations";

/**
 * PATCH /api/consultations/{id} (T7, API-06/10, CONS-02..04, SEC-11).
 *
 * Thin handler: authenticate -> authorize -> validate id + body -> service ->
 * map. Business rules live in lib/services/consultations so they are testable
 * without HTTP. `student_id` is derived only from the authenticated user
 * (API-03); the RPC/trigger/RLS remain the database backstops.
 *
 * Under Cache Components this is a non-GET method, so it is never cached, and it
 * reads cookies via requireUser(), so it always runs at request time.
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await requireUser();
  if (!user) {
    return errorResponse(401, "UNAUTHENTICATED", "Authentication required.");
  }

  if (!(await requireRole("student"))) {
    return errorResponse(
      403,
      "FORBIDDEN",
      "Only students can modify consultations.",
    );
  }

  const { id } = await params;

  // Decision (recorded in DECISIONS.md): a path id that is not a well-formed
  // UUID cannot identify a consultation, so it is 404, distinct from the 400
  // used for body validation.
  if (!UUID_SYNTAX.test(id)) {
    return errorResponse(404, "NOT_FOUND", "Consultation not found.");
  }

  // Consistent with T5: require a JSON content type so a cross-site HTML form
  // cannot post to this session-authenticated route (documented safeguard).
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return errorResponse(
      400,
      "VALIDATION_ERROR",
      "Request body must be JSON (Content-Type: application/json).",
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorResponse(
      400,
      "VALIDATION_ERROR",
      "Request body must be valid JSON.",
    );
  }

  const parsed = updateConsultationSchema.safeParse(body);
  if (!parsed.success) {
    return errorResponse(400, "VALIDATION_ERROR", "Invalid request body.", {
      issues: parsed.error.issues.map((issue) => ({
        path: issue.path.map(String).join("."),
        message: issue.message,
      })),
    });
  }

  try {
    const consultation = await updateConsultation(user.id, id, parsed.data);
    return Response.json(consultation, { status: 200 });
  } catch (error) {
    if (error instanceof ServiceError) {
      return errorResponse(
        error.status,
        error.code,
        error.message,
        error.details,
      );
    }

    console.error("PATCH /api/consultations/[id] failed", error);
    return errorResponse(500, "INTERNAL_ERROR", "Something went wrong.");
  }
}
