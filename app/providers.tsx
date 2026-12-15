"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { ApiError } from "@/lib/api/error";
import { DASHBOARD_PATH, LOGIN_PATH } from "@/lib/auth/routes";
import { createClient } from "@/lib/supabase/client";

function makeQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Consultations change only through this UI (invalidated after a
        // mutation) or through the clock; a short staleness window avoids
        // refetching on every remount while staying current.
        staleTime: 30_000,
        gcTime: 5 * 60_000,
        // Retry a 5xx/network failure once; a 4xx is a UI message, not a blip.
        retry: (failureCount, error) =>
          failureCount < 1 &&
          !(error instanceof ApiError && error.status >= 400 && error.status < 500),
        // Also refreshes display_status when a tab regains focus (derived from
        // the database clock): past/upcoming can change while a tab is open.
        refetchOnWindowFocus: true,
        refetchOnReconnect: true,
      },
      mutations: {
        // Never repeat a write automatically (cancel is irreversible).
        retry: false,
      },
    },
  });
}

let browserQueryClient: QueryClient | undefined;

/**
 * A new client per server render (so no cache is shared between requests or
 * users) and one client per browser session. The query key includes the
 * authenticated user id, so one user's entry can never match another's.
 */
function getQueryClient(): QueryClient {
  if (typeof window === "undefined") return makeQueryClient();
  browserQueryClient ??= makeQueryClient();
  return browserQueryClient;
}

export function Providers({ children }: { children: ReactNode }) {
  const queryClient = getQueryClient();
  const userIdRef = useRef<string | null>(null);

  useEffect(() => {
    // Browser client is a singleton and must not be created during prerender.
    const supabase = createClient();

    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      const nextUserId = session?.user.id ?? null;
      const previousUserId = userIdRef.current;
      userIdRef.current = nextUserId;

      // Signed out here, in another tab, or expired. auth-js removes the
      // session storage before notifying, so cookies are already gone.
      if (event === "SIGNED_OUT") {
        queryClient.clear();
        if (window.location.pathname !== LOGIN_PATH) {
          window.location.assign(LOGIN_PATH);
        }
        return;
      }

      // A different user signed in from another tab (or replaced the session
      // from the login page). This also fires on a refocus with the same user,
      // so only an identity change navigates. A navigation is required: clearing
      // alone would let active queries refetch with the new cookie into a shell
      // rendered for the old user. The dashboard is the role-neutral home
      // (an admin is redirected to /admin by that page, AUTH-06).
      if (
        event === "SIGNED_IN" &&
        previousUserId !== null &&
        nextUserId !== null &&
        nextUserId !== previousUserId
      ) {
        queryClient.clear();
        window.location.assign(DASHBOARD_PATH);
      }
    });

    return () => data.subscription.unsubscribe();
  }, [queryClient]);

  return (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}
