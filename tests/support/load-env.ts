import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Minimal, dependency-free loader for the git-ignored `.env.local` file.
 * Vitest does not copy `.env.local` into process.env, so the local Supabase
 * integration tests read the URL and keys explicitly. Existing variables win.
 */
export function loadEnvLocal(): void {
  const filePath = resolve(process.cwd(), ".env.local");
  if (!existsSync(filePath)) {
    return;
  }

  const contents = readFileSync(filePath, "utf8");
  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const equals = line.indexOf("=");
    if (equals === -1) {
      continue;
    }
    const key = line.slice(0, equals).trim();
    const value = line.slice(equals + 1).trim();
    if (key && !(key in process.env)) {
      process.env[key] = value;
    }
  }
}
