"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";

/**
 * Ends the session. Navigation on sign-out is owned by the auth subscription in
 * app/providers.tsx (it also covers other tabs and expiry), so this button never
 * navigates; it only clears the cache and reports a failed request.
 */
export function LogoutButton() {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

  const logout = async () => {
    // Clear before signing out so no cached, user-specific data survives even
    // if the sign-out request fails part-way.
    queryClient.clear();
    setError(null);
    setIsPending(true);

    const supabase = createClient();
    const { error: signOutError } = await supabase.auth.signOut();

    // On success the SIGNED_OUT handler in app/providers.tsx navigates away.
    if (signOutError) {
      setError("Could not sign out. Please try again.");
      setIsPending(false);
    }
  };

  return (
    <div className="flex flex-col items-end gap-1">
      <Button type="button" onClick={logout} disabled={isPending}>
        {isPending ? "Signing out…" : "Logout"}
      </Button>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
