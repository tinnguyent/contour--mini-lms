import { Suspense } from "react";
import { redirect } from "next/navigation";

import { AdminDashboard } from "@/components/admin-dashboard";
import { requireRole } from "@/lib/auth/require-role";
import { requireUser } from "@/lib/auth/require-user";
import { DASHBOARD_PATH, LOGIN_PATH } from "@/lib/auth/routes";

/**
 * Protected admin page (read-only in the final app). Session-dependent, so the
 * auth check sits inside <Suspense> for Cache Components. The server passes
 * only the authenticated user's id/email; consultation rows are fetched in the
 * browser from the admin Route Handler, so another student's data never enters
 * the Next.js server cache or the RSC payload.
 */
async function AdminContent() {
  const user = await requireUser();
  if (!user) {
    redirect(LOGIN_PATH);
  }

  // A non-admin requesting /admin is sent to /dashboard (AUTH-06).
  if (!(await requireRole("admin"))) {
    redirect(DASHBOARD_PATH);
  }

  return <AdminDashboard userId={user.id} email={user.email ?? null} />;
}

export default function AdminPage() {
  return (
    <main className="flex min-h-svh w-full justify-center p-6 md:p-10">
      <div className="w-full max-w-5xl">
        <Suspense
          fallback={
            <p className="text-sm text-muted-foreground">Loading admin…</p>
          }
        >
          <AdminContent />
        </Suspense>
      </div>
    </main>
  );
}
