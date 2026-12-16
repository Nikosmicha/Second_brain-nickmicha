import "server-only";
import { z } from "zod";

const schema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(20),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20),
  /** base64 of 32 random bytes. Generate with: openssl rand -base64 32 */
  APP_ENCRYPTION_KEY: z.string().min(40),
  APP_ENCRYPTION_KEY_VERSION: z.coerce.number().int().min(1).default(1),
  /** Optional previous key, kept while old secrets are re-encrypted after a rotation. */
  APP_ENCRYPTION_KEY_PREVIOUS: z.string().optional(),
  ADMIN_EMAILS: z.string().default(""),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().default("gemini-flash-latest"),
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_MODEL: z.string().default("claude-haiku-5-5"),
  AI_DAILY_LIMIT: z.coerce.number().int().min(0).default(40),
  CRON_SECRET: z.string().optional(),
  MYDATA_ENV: z.enum(["production", "sandbox"]).default("production"),
});

export type ServerEnv = z.infer<typeof schema>;

let cached: ServerEnv | null = null;

export function serverEnv(): ServerEnv {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const missing = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
    throw new Error(`Missing or invalid server environment variables: ${missing}`);
  }
  cached = parsed.data;
  return cached;
}

export function adminEmails(): string[] {
  return serverEnv()
    .ADMIN_EMAILS.split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}
