import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ConflictError, InvalidPathError, sha256Hex, VaultService } from "@sb/core";
import { tempVault } from "./helpers";

describe("VaultService: reading and writing .md files", () => {
  it("creates, saves and reopens a note with identical bytes", async () => {
    const { dir, platform } = tempVault();
    const vault = new VaultService(platform);
    await vault.start();

    const note = await vault.create("Αστικό Δίκαιο", "Σπουδές");
    expect(note.path).toBe("Σπουδές/Αστικό Δίκαιο.md");

    const text = "---\ntags: [σπουδές]\n---\n# Αστικό Δίκαιο\n\n> [!note] Σωματείο\n> Ένωση 20 προσώπων.\n";
    const saved = await vault.save(note.path, text, note.hash);
    expect(saved.ok).toBe(true);

    expect(readFileSync(path.join(dir, "Σπουδές", "Αστικό Δίκαιο.md"), "utf8")).toBe(text);
    const reopened = await vault.open(note.path);
    expect(reopened.content).toBe(text);
    expect(reopened.hash).toBe(await sha256Hex(text));
  });

  it("gives unique names to notes with the same title", async () => {
    const { platform } = tempVault();
    const vault = new VaultService(platform);
    await vault.start();
    const a = await vault.create("Ιδέα");
    const b = await vault.create("Ιδέα");
    expect([a.path, b.path]).toEqual(["Ιδέα.md", "Ιδέα 2.md"]);
  });

  it("leaves no temporary files behind", async () => {
    const { dir, platform } = tempVault();
    const vault = new VaultService(platform);
    await vault.start();
    const n = await vault.create("Καθαρό");
    await vault.save(n.path, "# Καθαρό\n\nνέο", n.hash);
    expect(readdirSync(dir).filter((f) => f.includes(".tmp-"))).toEqual([]);
  });

  it("never overwrites a change made outside the app", async () => {
    const { dir, platform } = tempVault();
    const vault = new VaultService(platform);
    await vault.start();
    const n = await vault.create("Κοινή");

    // Someone else (another program, a sync) edits the file.
    writeFileSync(path.join(dir, "Κοινή.md"), "# Κοινή\n\nαλλαγή απ' έξω\n", "utf8");

    const result = await vault.save(n.path, "# Κοινή\n\nη δική μου αλλαγή\n", n.hash);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.conflict.diskContent).toContain("αλλαγή απ' έξω");
    expect(readFileSync(path.join(dir, "Κοινή.md"), "utf8")).toContain("αλλαγή απ' έξω");
  });

  it("refuses to create over an existing file", async () => {
    const { platform } = tempVault();
    await expect(platform.fs.writeAtomic("x.md", "a", null)).resolves.toBeUndefined();
    await expect(platform.fs.writeAtomic("x.md", "b", null)).rejects.toBeInstanceOf(ConflictError);
  });

  it("moves deleted notes to .kos/trash instead of deleting them", async () => {
    const { dir, platform } = tempVault();
    const vault = new VaultService(platform);
    await vault.start();
    const n = await vault.create("Προς διαγραφή");
    await vault.trash(n.path);
    expect(existsSync(path.join(dir, "Προς διαγραφή.md"))).toBe(false);
    const trashed = readdirSync(path.join(dir, ".kos", "trash"));
    expect(trashed).toHaveLength(1);
    expect(trashed[0]).toContain("Προς διαγραφή.md");
    expect(await vault.listNotes()).toEqual([]);
  });

  it("rejects paths that leave the vault", async () => {
    const { platform } = tempVault();
    const vault = new VaultService(platform);
    await vault.start();
    await expect(vault.save("../έξω.md", "x", null)).rejects.toBeInstanceOf(InvalidPathError);
    await expect(vault.open("/etc/passwd")).rejects.toBeInstanceOf(InvalidPathError);
  });
});
