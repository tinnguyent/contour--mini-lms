import { errorResponse, ServiceError } from "@/lib/api/error";
import { requireRole } from "@/lib/auth/require-role";
import { requireUser } from "@/lib/auth/require-user";
import { createConsultationSchema } from "@/lib/schemas/consultations";
import { createConsultation } from "@/lib/services/consultations";

/**
 * POST /api/consultations (T5, API-04).
 *
 * Thin handler: authenticate -> authorize -> validate -> service -> map. All
 * business rules live in lib/services/consultations so they are testable
 * without HTTP. `student_id` is derived only from the authenticated user.
 */
export async function POST(request: Request) {
  const user = await requireUser();
  if (!user) {
    return errorResponse(401, "UNAUTHENTICATED", "Authentication required.");
  }

  if (!(await requireRole("student"))) {
    return errorResponse(
      403,
      "FORBIDDEN",
      "Only students can create consultations.",
    );
  }

  // Additional safeguard (not full CSRF protection): require a JSON content
  // type so a cross-site HTML form cannot post to this session-authenticated
  // route. Documented in DECISIONS.md.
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

  const parsed = createConsultationSchema.safeParse(body);
  if (!parsed.success) {
    return errorResponse(400, "VALIDATION_ERROR", "Invalid request body.", {
      issues: parsed.error.issues.map((issue) => ({
        path: issue.path.map(String).join("."),
        message: issue.message,
      })),
    });
  }

  try {
    const consultation = await createConsultation(parsed.data);
    return Response.json(consultation, { status: 201 });
  } catch (error) {
    if (error instanceof ServiceError) {
      return errorResponse(
        error.status,
        error.code,
        error.message,
        error.details,
      );
    }

    // Unknown failure: log server-side only, return a generic message (API-23).
    console.error("POST /api/consultations failed", error);
    return errorResponse(500, "INTERNAL_ERROR", "Something went wrong.");
  }
}
