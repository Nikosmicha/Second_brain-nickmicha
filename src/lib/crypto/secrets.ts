import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { serverEnv } from "@/lib/env";

/**
 * AES-256-GCM encryption for credentials stored in the database. The master key lives only in
 * the server environment. Each ciphertext is bound (as additional authenticated data) to the row
 * it belongs to, so a value copied into another business's row fails to decrypt.
 */

export interface SealedSecret {
  ciphertext: string;
  iv: string;
  auth_tag: string;
  key_version: number;
}

function keyFromBase64(b64: string): Buffer {
  const key = Buffer.from(b64, "base64");
  if (key.length !== 32) throw new Error("APP_ENCRYPTION_KEY must be 32 bytes, base64-encoded");
  return key;
}

function keys(): Map<number, Buffer> {
  const env = serverEnv();
  const map = new Map<number, Buffer>();
  map.set(env.APP_ENCRYPTION_KEY_VERSION, keyFromBase64(env.APP_ENCRYPTION_KEY));
  if (env.APP_ENCRYPTION_KEY_PREVIOUS) {
    const [v, k] = env.APP_ENCRYPTION_KEY_PREVIOUS.split(":");
    map.set(Number(v), keyFromBase64(k));
  }
  return map;
}

export function sealSecret(plaintext: string, context: string): SealedSecret {
  const env = serverEnv();
  const key = keys().get(env.APP_ENCRYPTION_KEY_VERSION)!;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(context, "utf8"));
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return {
    ciphertext: ct.toString("base64"),
    iv: iv.toString("base64"),
    auth_tag: cipher.getAuthTag().toString("base64"),
    key_version: env.APP_ENCRYPTION_KEY_VERSION,
  };
}

export function openSecret(sealed: SealedSecret, context: string): string {
  const key = keys().get(sealed.key_version);
  if (!key) throw new Error(`No encryption key for version ${sealed.key_version}`);
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(sealed.iv, "base64"));
  decipher.setAAD(Buffer.from(context, "utf8"));
  decipher.setAuthTag(Buffer.from(sealed.auth_tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(sealed.ciphertext, "base64")), decipher.final()]).toString("utf8");
}

export const secretContext = {
  mydata: (businessId: string) => `integration:mydata:${businessId}`,
  aiKey: (userId: string) => `user:ai-key:${userId}`,
};
