import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SCHEMA_VERSION, SearchIndex, VaultService } from "@sb/core";
import { createNodePlatform } from "../src/index";
import { tempVault } from "./helpers";

const NOTES: Record<string, string> = {
  "Σπουδές/Νομικά Πρόσωπα.md":
    "# Νομικά Πρόσωπα\n\n## Σωματείο\nΤο Σωματείο είναι ένωση τουλάχιστον 20 προσώπων με μη κερδοσκοπικό σκοπό.\nΤο Ίδρυμα είναι περιουσία αφιερωμένη σε σκοπό.",
  "Σπουδές/Αστική Εταιρεία.md":
    "# Αστική Εταιρεία\n\nΓια να αποκτήσει νομική προσωπικότητα πρέπει να τηρηθούν δημοσιότητες στο ΓΕΜΗ (ΑΚ 784).",
  "Projects/Second Brain.md": "---\nstatus: Active\n---\n# Second Brain\n\nLocal-first notes app with search.",
};

function writeNotes(dir: string): void {
  for (const [rel, content] of Object.entries(NOTES)) {
    const full = path.join(dir, ...rel.split("/"));
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content, "utf8");
  }
}

async function startedVault() {
  const { dir, platform } = tempVault();
  writeNotes(dir);
  const vault = new VaultService(platform);
  const report = await vault.start();
  return { dir, platform, vault, report };
}

describe("search in Greek", () => {
  it("indexes existing files on start", async () => {
    const { report } = await startedVault();
    expect(report).toEqual({ added: 3, updated: 0, removed: 0, unchanged: 0 });
  });

  it.each([
    ["σωματειο", "Σπουδές/Νομικά Πρόσωπα.md"],
    ["ΣΩΜΑΤΕΙΟ", "Σπουδές/Νομικά Πρόσωπα.md"],
    ["Σωματείο", "Σπουδές/Νομικά Πρόσωπα.md"],
    ["ενωση προσωπων", "Σπουδές/Νομικά Πρόσωπα.md"],
    ["προσωπικότητας", "Σπουδές/Αστική Εταιρεία.md"],
    ["νομικής προσωπικότητας", "Σπουδές/Αστική Εταιρεία.md"],
    ["δημοσιότητα", "Σπουδές/Αστική Εταιρεία.md"],
    ["ΑΚ 784", "Σπουδές/Αστική Εταιρεία.md"],
    ["local-first", "Projects/Second Brain.md"],
  ])("“%s” finds %s first", async (query, expected) => {
    const { vault } = await startedVault();
    const hits = await vault.index.search(query);
    expect(hits[0]?.path).toBe(expected);
  });

  it("ranks title matches above body matches", async () => {
    const { vault } = await startedVault();
    const hits = await vault.index.search("νομικα προσωπα");
    expect(hits[0]?.title).toBe("Νομικά Πρόσωπα");
  });

  it("ranks a note with a matching heading above a short note that only mentions the word", async () => {
    const { platform, vault } = await startedVault();
    await platform.fs.writeAtomic("Καλώς ήρθες.md", "# Καλώς ήρθες\n\nΡώτα: πόσα πρόσωπα χρειάζεται ένα σωματείο;");
    await vault.index.syncWithVault(platform.fs);
    const hits = await vault.index.search("ΣΩΜΑΤΕΙΟ");
    expect(hits.map((h) => h.path)).toEqual(["Σπουδές/Νομικά Πρόσωπα.md", "Καλώς ήρθες.md"]);
  });

  it("returns snippets with the original accents", async () => {
    const { vault } = await startedVault();
    const [hit] = await vault.index.search("ιδρυμα");
    expect(hit?.snippet.find((p) => p.hit)?.text).toBe("Ίδρυμα");
  });

  it("returns nothing for empty or symbol-only queries", async () => {
    const { vault } = await startedVault();
    expect(await vault.index.search("  ")).toEqual([]);
    expect(await vault.index.search("?!")).toEqual([]);
  });
});

describe("keeping the index in line with the files", () => {
  it("updates after a save and finds the new text", async () => {
    const { vault } = await startedVault();
    const note = await vault.open("Projects/Second Brain.md");
    await vault.save(note.path, `${note.content}\n\nΝέα παράγραφος για τον αυτοκινητόδρομο.`, note.hash);
    expect((await vault.index.search("αυτοκινητοδρομο"))[0]?.path).toBe("Projects/Second Brain.md");
  });

  it("catches changes made while the app was closed", async () => {
    const { dir } = tempVault();
    writeNotes(dir);
    const dbFile = path.join(dir, ".kos", "index.sqlite");
    mkdirSync(path.dirname(dbFile), { recursive: true });

    const first = createNodePlatform(dir, { dbFile });
    await new VaultService(first).start();
    first.db.close();

    // While "closed": one edit, one delete, one rename, one new file.
    writeFileSync(path.join(dir, "Projects", "Second Brain.md"), "# Second Brain\n\nεπεξεργασία", "utf8");
    rmSync(path.join(dir, "Σπουδές", "Αστική Εταιρεία.md"));
    renameSync(path.join(dir, "Σπουδές", "Νομικά Πρόσωπα.md"), path.join(dir, "Σπουδές", "Πρόσωπα.md"));
    writeFileSync(path.join(dir, "Νέα.md"), "# Νέα\n\nκαινούργια σημείωση", "utf8");

    const second = createNodePlatform(dir, { dbFile });
    const report = await new VaultService(second).start();
    expect(report).toEqual({ added: 2, updated: 1, removed: 2, unchanged: 0 });
    const paths = (await new SearchIndex(second.db).list()).map((n) => n.path);
    expect(paths).toEqual(["Projects/Second Brain.md", "Νέα.md", "Σπουδές/Πρόσωπα.md"]);
    second.db.close();
  });

  it("drops and rebuilds an index with an old schema version", async () => {
    const { platform, vault } = await startedVault();
    await platform.db.batch([{ sql: "UPDATE meta SET value = '0' WHERE key = 'schema_version'" }]);
    const index = new SearchIndex(platform.db);
    expect(await index.open()).toBe(true);
    expect(await index.list()).toEqual([]);
    const report = await index.syncWithVault(platform.fs);
    expect(report.added).toBe(3);
    expect((await platform.db.all("SELECT value FROM meta"))[0]?.value).toBe(String(SCHEMA_VERSION));
    expect((await vault.index.search("σωματειο")).length).toBe(1);
  });

  it("random edits from the app and from outside: index always equals a fresh rebuild", async () => {
    const { dir, platform, vault } = await startedVault();
    let seed = 42;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    const words = ["σωματείο", "ίδρυμα", "εταιρεία", "δίκαιο", "notes", "ΓΕΜΗ", "προσωπικότητα"];

    for (let step = 0; step < 60; step++) {
      const notes = await platform.fs.listMarkdown();
      const op = rand(5);
      const text = `# Σημείωση ${step}\n\n${words[rand(words.length)]} ${words[rand(words.length)]}`;
      if (op === 0 || notes.length === 0) {
        await vault.create(`Τυχαία ${rand(5)}`);
      } else {
        const target = notes[rand(notes.length)]!;
        if (op === 1) {
          const opened = await vault.open(target.path);
          await vault.save(target.path, text, opened.hash);
        } else if (op === 2) {
          writeFileSync(path.join(dir, ...target.path.split("/")), text, "utf8"); // external edit
          await vault.index.syncWithVault(platform.fs);
        } else if (op === 3) {
          await vault.trash(target.path);
        } else {
          rmSync(path.join(dir, ...target.path.split("/"))); // external delete
          await vault.index.syncWithVault(platform.fs);
        }
      }
    }

    const live = await vault.index.list();
    const fresh = createNodePlatform(dir);
    const rebuilt = new SearchIndex(fresh.db);
    await rebuilt.open();
    await rebuilt.syncWithVault(fresh.fs);
    expect(live).toEqual(await rebuilt.list());
    for (const w of ["σωματειο", "γεμη", "notes"]) {
      expect((await vault.index.search(w)).map((h) => h.path).sort()).toEqual(
        (await rebuilt.search(w)).map((h) => h.path).sort(),
      );
    }
    fresh.db.close();
  });
});
