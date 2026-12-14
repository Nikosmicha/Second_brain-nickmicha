import type { Platform } from "@sb/core";

export const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export async function createPlatform(): Promise<Platform> {
  if (isTauri) {
    const { createTauriPlatform } = await import("./tauri");
    return createTauriPlatform();
  }
  const { createMockPlatform } = await import("./mock");
  return createMockPlatform();
}
