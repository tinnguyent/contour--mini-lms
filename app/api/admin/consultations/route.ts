import { errorResponse, ServiceError } from "@/lib/api/error";
import { requireRole } from "@/lib/auth/require-role";
import { requireUser } from "@/lib/auth/require-user";
import { listConsultationsSchema } from "@/lib/schemas/consultations";
import { listAdminConsultations } from "@/lib/services/consultations";

/**
 * GET /api/admin/consultations (T8, ADM-01..03, API-05/11, API-30..32).
 *
 * Thin handler: authenticate -> authorize(admin) -> validate query -> service ->
 * map. Lists every student's consultations (ADM-01) with the owning student's
 * email embedded in the same query (ADM-03). It reuses T6's query parser and
 * error mapping. requireUser() reads cookies, so this handler is dynamic and
 * never caches another user's data.
 */
export async function GET(request: Request) {
  const user = await requireUser();
  if (!user) {
    return errorResponse(401, "UNAUTHENTICATED", "Authentication required.");
  }

  if (!(await requireRole("admin"))) {
    return errorResponse(
      403,
      "FORBIDDEN",
      "Only admins can list all consultations.",
    );
  }

  const url = new URL(request.url);
  const parsed = listConsultationsSchema.safeParse({
    status: url.searchParams.get("status") ?? undefined,
    limit: url.searchParams.get("limit") ?? undefined,
    offset: url.searchParams.get("offset") ?? undefined,
  });
  if (!parsed.success) {
    return errorResponse(400, "VALIDATION_ERROR", "Invalid query parameters.", {
      issues: parsed.error.issues.map((issue) => ({
        path: issue.path.map(String).join("."),
        message: issue.message,
      })),
    });
  }

  try {
    const page = await listAdminConsultations(parsed.data);
    return Response.json(page, { status: 200 });
  } catch (error) {
    if (error instanceof ServiceError) {
      return errorResponse(
        error.status,
        error.code,
        error.message,
        error.details,
      );
    }

    console.error("GET /api/admin/consultations failed", error);
    return errorResponse(500, "INTERNAL_ERROR", "Something went wrong.");
  }
}