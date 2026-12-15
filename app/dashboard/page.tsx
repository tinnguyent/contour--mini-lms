import { Suspense } from "react";
import { redirect } from "next/navigation";

import { StudentDashboard } from "@/components/student-dashboard";
import { requireRole } from "@/lib/auth/require-role";
import { requireUser } from "@/lib/auth/require-user";
import { ADMIN_PATH, LOGIN_PATH } from "@/lib/auth/routes";
import { createClient } from "@/lib/supabase/server";

/**
 * Protected student page. The session read is request-time data, so it lives
 * inside a <Suspense> boundary (required by Cache Components); the static shell
 * renders instantly and the authenticated content streams in. The server passes
 * only the authenticated user's id/email; consultation rows are fetched in the
 * browser from the existing Route Handler so they never enter a server cache.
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

  // BOOK-02: pre-fill the booking form from the student's own profile row
  // (RLS owner policy), never from user_metadata. This is request-time data
  // inside the Suspense boundary, so it is never cached or shared.
  const supabase = await createClient();
  const { data: profile } = await supabase
    .from("profiles")
    .select("first_name, last_name")
    .eq("id", user.id)
    .maybeSingle();

  return (
    <StudentDashboard
      userId={user.id}
      email={user.email ?? null}
      firstName={profile?.first_name ?? ""}
      lastName={profile?.last_name ?? ""}
    />
  );
}

export default function DashboardPage() {
  return (
    <main className="flex min-h-svh w-full justify-center p-6 md:p-10">
      <div className="w-full max-w-5xl">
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
