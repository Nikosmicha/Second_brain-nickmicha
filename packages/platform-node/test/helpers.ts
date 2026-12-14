import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach } from "vitest";
import { createNodePlatform, type NodePlatform } from "../src/index";

const dirs: string[] = [];
const platforms: NodePlatform[] = [];

afterEach(() => {
  for (const p of platforms.splice(0)) p.db.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

export function tempVault(): { dir: string; platform: NodePlatform } {
  const dir = mkdtempSync(path.join(os.tmpdir(), "sb-vault-"));
  dirs.push(dir);
  const platform = createNodePlatform(dir);
  platforms.push(platform);
  return { dir, platform };
}
