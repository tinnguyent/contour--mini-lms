import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { createClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/database.types";
import { createClient as createServerClient } from "@/lib/supabase/server";
import { errorResponse } from "@/lib/api/error";
import { requireRole } from "@/lib/auth/require-role";
import { requireUser } from "@/lib/auth/require-user";
import { isProtectedPage } from "@/lib/auth/routes";
import { loadEnvLocal } from "../support/load-env";

loadEnvLocal();

// The unit tests stub the server Supabase client. Vitest hoists this above the
// imports, so the `createServerClient` import above resolves to the mock.
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

type ServerClient = Awaited<ReturnType<typeof createServerClient>>;

// Test double: the real SupabaseClient is huge, so we stub only the members a
// given test exercises and cast to the client type.
function asServerClient(client: Record<string, unknown>): ServerClient {
  return client as unknown as ServerClient;
}

describe("isProtectedPage", () => {
  it("protects only the dashboard and admin pages", () => {
    expect(isProtectedPage("/dashboard")).toBe(true);
    expect(isProtectedPage("/dashboard/anything")).toBe(true);
    expect(isProtectedPage("/admin")).toBe(true);
    expect(isProtectedPage("/admin/anything")).toBe(true);
  });

  it("never treats /api or public routes as protected pages", () => {
    expect(isProtectedPage("/api/consultations")).toBe(false);
    expect(isProtectedPage("/api/admin/consultations")).toBe(false);
    expect(isProtectedPage("/auth/login")).toBe(false);
    expect(isProtectedPage("/")).toBe(false);
  });
});

describe("errorResponse (API-20 shape)", () => {
  it("returns the single error shape with the given status", async () => {
    const res = errorResponse(
      401,
      "UNAUTHENTICATED",
      "Authentication required.",
    );

    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toEqual({
      error: { code: "UNAUTHENTICATED", message: "Authentication required." },
    });
  });

  it("includes details only when provided", async () => {
    const res = errorResponse(400, "VALIDATION_ERROR", "Bad input.", {
      field: "email",
    });

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({
      error: {
        code: "VALIDATION_ERROR",
        message: "Bad input.",
        details: { field: "email" },
      },
    });
  });
});

describe("requireUser", () => {
  const mockedCreateClient = vi.mocked(createServerClient);

  beforeEach(() => {
    mockedCreateClient.mockReset();
  });

  it("returns the user reported by getUser()", async () => {
    const user = { id: "user-1", email: "student@example.com" };
    const getUser = vi.fn().mockResolvedValue({ data: { user }, error: null });
    mockedCreateClient.mockResolvedValue(asServerClient({ auth: { getUser } }));

    await expect(requireUser()).resolves.toBe(user);
    expect(getUser).toHaveBeenCalledTimes(1);
  });

  it("returns null when getUser() has no user", async () => {
    const getUser = vi
      .fn()
      .mockResolvedValue({ data: { user: null }, error: null });
    mockedCreateClient.mockResolvedValue(asServerClient({ auth: { getUser } }));

    await expect(requireUser()).resolves.toBeNull();
    expect(getUser).toHaveBeenCalledTimes(1);
  });

  it("returns null when getUser() reports an error", async () => {
    const getUser = vi.fn().mockResolvedValue({
      data: { user: null },
      error: new Error("invalid session"),
    });
    mockedCreateClient.mockResolvedValue(asServerClient({ auth: { getUser } }));

    await expect(requireUser()).resolves.toBeNull();
  });
});

describe("requireRole", () => {
  const mockedCreateClient = vi.mocked(createServerClient);

  beforeEach(() => {
    mockedCreateClient.mockReset();
  });

  it("checks admin through is_admin()", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null });
    mockedCreateClient.mockResolvedValue(asServerClient({ rpc }));

    await expect(requireRole("admin")).resolves.toBe(true);
    expect(rpc).toHaveBeenCalledWith("is_admin");
  });

  it("checks student through is_student()", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null });
    mockedCreateClient.mockResolvedValue(asServerClient({ rpc }));

    await expect(requireRole("student")).resolves.toBe(true);
    expect(rpc).toHaveBeenCalledWith("is_student");
  });

  it("returns false when the database helper says no", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: false, error: null });
    mockedCreateClient.mockResolvedValue(asServerClient({ rpc }));

    await expect(requireRole("admin")).resolves.toBe(false);
  });

  it("returns false when the database helper errors", async () => {
    const rpc = vi
      .fn()
      .mockResolvedValue({ data: null, error: new Error("x") });
    mockedCreateClient.mockResolvedValue(asServerClient({ rpc }));

    await expect(requireRole("admin")).resolves.toBe(false);
  });
});

// --- Integration tests against the running local Supabase stack (TEST-06) ---
// Requires `supabase start`, a reset+seeded database, and .env.local with
// NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY and the
// test-only SUPABASE_SECRET_KEY. The secret key is used ONLY here, for
// verification and cleanup; it never enters application code.

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const SECRET_KEY = process.env.SUPABASE_SECRET_KEY;
const hasIntegrationEnv = Boolean(
  SUPABASE_URL && PUBLISHABLE_KEY && SECRET_KEY,
);

const EMAIL_PREFIX = "t4-auth-test-";
const PASSWORD = "Password123!";

function requireEnv(value: string | undefined, name: string): string {
  if (!value) {
    throw new Error(
      `Missing ${name}. Auth integration tests need a running local Supabase stack and .env.local.`,
    );
  }
  return value;
}

function anonClient() {
  return createClient<Database>(
    requireEnv(SUPABASE_URL, "NEXT_PUBLIC_SUPABASE_URL"),
    requireEnv(PUBLISHABLE_KEY, "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"),
    { auth: { autoRefreshToken: false, persistSession: false } },
  );
}

function adminClient() {
  return createClient<Database>(
    requireEnv(SUPABASE_URL, "NEXT_PUBLIC_SUPABASE_URL"),
    requireEnv(SECRET_KEY, "SUPABASE_SECRET_KEY"),
    { auth: { autoRefreshToken: false, persistSession: false } },
  );
}

type AdminClient = ReturnType<typeof adminClient>;

// Delete every test-created user (prefix-scoped) so the suite cleans up even
// when an assertion throws partway through.
async function sweepTestUsers(admin: AdminClient): Promise<void> {
  const ids: string[] = [];
  let page = 1;
  const perPage = 1000;

  for (;;) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage });
    if (error) throw error;
    for (const user of data.users) {
      if (user.email?.startsWith(EMAIL_PREFIX)) {
        ids.push(user.id);
      }
    }
    if (data.users.length < perPage) break;
    page += 1;
  }

  for (const id of ids) {
    await admin.auth.admin.deleteUser(id);
  }
}

async function userExistsByEmail(
  admin: AdminClient,
  email: string,
): Promise<boolean> {
  let page = 1;
  const perPage = 1000;

  for (;;) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage });
    if (error) throw error;
    if (data.users.some((user) => user.email === email)) return true;
    if (data.users.length < perPage) return false;
    page += 1;
  }
}

describe.runIf(hasIntegrationEnv)("auth integration (local Supabase)", () => {
  beforeAll(async () => {
    await sweepTestUsers(adminClient());
  });

  afterAll(async () => {
    await sweepTestUsers(adminClient());
  });

  it("creates a student even when role:admin is sent in metadata (TEST-06a)", async () => {
    const email = `${EMAIL_PREFIX}role-${Date.now()}@example.com`;
    const anon = anonClient();

    const { data, error } = await anon.auth.signUp({
      email,
      password: PASSWORD,
      options: {
        data: { first_name: "Role", last_name: "Escalation", role: "admin" },
      },
    });

    expect(error).toBeNull();
    if (!data.user) {
      throw new Error("signUp did not return a user");
    }

    const admin = adminClient();
    const { data: profile, error: profileError } = await admin
      .from("profiles")
      .select("role, first_name, last_name")
      .eq("id", data.user.id)
      .single();

    expect(profileError).toBeNull();
    expect(profile).toMatchObject({
      role: "student",
      first_name: "Role",
      last_name: "Escalation",
    });
  });

  it("fails sign-up with a blank name and leaves no auth.users row (TEST-06b)", async () => {
    const email = `${EMAIL_PREFIX}blank-${Date.now()}@example.com`;
    const anon = anonClient();

    const { data, error } = await anon.auth.signUp({
      email,
      password: PASSWORD,
      options: { data: { first_name: "   ", last_name: "Blank" } },
    });

    expect(error).not.toBeNull();
    expect(data.user).toBeNull();
    expect(data.session).toBeNull();

    const admin = adminClient();
    await expect(userExistsByEmail(admin, email)).resolves.toBe(false);

    const { data: rows, error: profileError } = await admin
      .from("profiles")
      .select("id")
      .eq("email", email);
    expect(profileError).toBeNull();
    expect(rows ?? []).toHaveLength(0);
  });

  it("resolves roles via is_admin()/is_student() and logs out for both roles", async () => {
    const student = anonClient();
    const studentLogin = await student.auth.signInWithPassword({
      email: "student.a@example.com",
      password: PASSWORD,
    });
    expect(studentLogin.error).toBeNull();

    const studentIsStudent = await student.rpc("is_student");
    expect(studentIsStudent.error).toBeNull();
    expect(studentIsStudent.data).toBe(true);

    const studentIsAdmin = await student.rpc("is_admin");
    expect(studentIsAdmin.error).toBeNull();
    expect(studentIsAdmin.data).toBe(false);

    const studentSignOut = await student.auth.signOut();
    expect(studentSignOut.error).toBeNull();
    const studentAfterLogout = await student.auth.getUser();
    expect(studentAfterLogout.data.user).toBeNull();

    const adminSession = anonClient();
    const adminLogin = await adminSession.auth.signInWithPassword({
      email: "admin@example.com",
      password: PASSWORD,
    });
    expect(adminLogin.error).toBeNull();

    const adminIsAdmin = await adminSession.rpc("is_admin");
    expect(adminIsAdmin.error).toBeNull();
    expect(adminIsAdmin.data).toBe(true);

    const adminIsStudent = await adminSession.rpc("is_student");
    expect(adminIsStudent.error).toBeNull();
    expect(adminIsStudent.data).toBe(false);

    const adminSignOut = await adminSession.auth.signOut();
    expect(adminSignOut.error).toBeNull();
    const adminAfterLogout = await adminSession.auth.getUser();
    expect(adminAfterLogout.data.user).toBeNull();
  });
});
