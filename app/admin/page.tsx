import { Suspense } from "react";
import { redirect } from "next/navigation";

import { LogoutButton } from "@/components/logout-button";
import { requireRole } from "@/lib/auth/require-role";
import { requireUser } from "@/lib/auth/require-user";
import { DASHBOARD_PATH, LOGIN_PATH } from "@/lib/auth/routes";

/**
 * Protected admin page (read-only in the final app). Session-dependent, so the
 * auth check sits inside <Suspense> for Cache Components.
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

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-bold">Admin</h1>
        <LogoutButton />
      </div>
      <p className="text-sm text-muted-foreground">Signed in as {user.email}.</p>
      <p className="text-sm text-muted-foreground">
        All students&apos; consultations will appear here (read-only).
      </p>
    </div>
  );
}

export default function AdminPage() {
  return (
    <main className="flex min-h-svh w-full items-center justify-center p-6 md:p-10">
      <div className="w-full max-w-2xl">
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
