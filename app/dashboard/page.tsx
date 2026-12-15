import { Suspense } from "react";
import { redirect } from "next/navigation";

import { LogoutButton } from "@/components/logout-button";
import { requireRole } from "@/lib/auth/require-role";
import { requireUser } from "@/lib/auth/require-user";
import { ADMIN_PATH, LOGIN_PATH } from "@/lib/auth/routes";

/**
 * Protected student page. The session read is request-time data, so it lives
 * inside a <Suspense> boundary (required by Cache Components); the static shell
 * renders instantly and the authenticated content streams in.
 */
async function DashboardContent() {
  // Authenticate first; role checks are only meaningful for a real user.
  const user = await requireUser();
  if (!user) {
    redirect(LOGIN_PATH);
  }

  // Admins are not students: send them to their own page (AUTH-06).
  if (!(await requireRole("student"))) {
    redirect(ADMIN_PATH);
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-bold">Student dashboard</h1>
        <LogoutButton />
      </div>
      <p className="text-sm text-muted-foreground">Signed in as {user.email}.</p>
      <p className="text-sm text-muted-foreground">
        Your consultations will appear here.
      </p>
    </div>
  );
}

export default function DashboardPage() {
  return (
    <main className="flex min-h-svh w-full items-center justify-center p-6 md:p-10">
      <div className="w-full max-w-2xl">
        <Suspense
          fallback={
            <p className="text-sm text-muted-foreground">Loading dashboard…</p>
          }
        >
          <DashboardContent />
        </Suspense>
      </div>
    </main>
  );
}
