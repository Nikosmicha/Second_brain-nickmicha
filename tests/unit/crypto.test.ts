import { beforeAll, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";

beforeAll(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://localhost:54321");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key-for-tests-only-000000");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-key-for-tests-only-0000");
  vi.stubEnv("APP_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
  vi.stubEnv("APP_ENCRYPTION_KEY_VERSION", "2");
});

describe("credential encryption (AES-256-GCM)", () => {
  it("round-trips, never stores plaintext, and uses a fresh IV each time", async () => {
    const { sealSecret, openSecret, secretContext } = await import("@/lib/crypto/secrets");
    const ctx = secretContext.mydata("biz-1");
    const plain = JSON.stringify({ userId: "user", subscriptionKey: "super-secret-key-123" });
    const a = sealSecret(plain, ctx);
    const b = sealSecret(plain, ctx);
    expect(a.ciphertext).not.toContain("super-secret");
    expect(Buffer.from(a.ciphertext, "base64").toString("utf8")).not.toContain("super-secret");
    expect(a.iv).not.toBe(b.iv);
    expect(a.key_version).toBe(2);
    expect(openSecret(a, ctx)).toBe(plain);
  });

  it("refuses a secret copied into another business's row", async () => {
    const { sealSecret, openSecret, secretContext } = await import("@/lib/crypto/secrets");
    const sealed = sealSecret("k", secretContext.mydata("biz-1"));
    expect(() => openSecret(sealed, secretContext.mydata("biz-2"))).toThrow();
  });

  it("refuses tampered ciphertext and unknown key versions", async () => {
    const { sealSecret, openSecret } = await import("@/lib/crypto/secrets");
    const sealed = sealSecret("value", "ctx");
    const bytes = Buffer.from(sealed.ciphertext, "base64");
    bytes[0] ^= 0xff;
    expect(() => openSecret({ ...sealed, ciphertext: bytes.toString("base64") }, "ctx")).toThrow();
    expect(() => openSecret({ ...sealed, key_version: 9 }, "ctx")).toThrow(/version 9/);
  });
});
