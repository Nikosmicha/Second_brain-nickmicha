import { describe, expect, it } from "vitest";
import { assembleNotesContext, buildChatMlPrompt, buildNotesQuestion, VaultService } from "@sb/core";
import { tempVault } from "./helpers";

describe("answering from notes (retrieval → prompt → model)", () => {
  it("puts the most relevant note first in the prompt and streams the answer", async () => {
    const { platform } = tempVault();
    const vault = new VaultService(platform);
    await vault.start();
    const a = await vault.create("Σωματείο");
    await vault.save(a.path, "# Σωματείο\n\nΈνωση τουλάχιστον 20 προσώπων με μη κερδοσκοπικό σκοπό.", a.hash);
    const b = await vault.create("Συνταγή");
    await vault.save(b.path, "# Συνταγή\n\nΑλεύρι, νερό, αλάτι.", b.hash);

    const question = "Πόσα πρόσωπα χρειάζεται ένα σωματείο;";
    // A natural question: most words are not in the note, so retrieval uses "any word".
    expect(await vault.index.search(question)).toEqual([]);
    const hits = await vault.index.search(question, 8, "any");
    const contents = new Map<string, string>();
    for (const h of hits) contents.set(h.path, (await vault.open(h.path)).content);
    const sources = assembleNotesContext(hits, contents);
    expect(sources.map((s) => s.path)).toEqual(["Σωματείο.md"]);

    const prompt = buildChatMlPrompt(buildNotesQuestion(question, sources));
    expect(prompt).toContain("[1] Σωματείο");
    expect(prompt).not.toContain("Αλεύρι");

    platform.llm.files.set("test.gguf", 1);
    await platform.llm.load("test.gguf", { nCtx: 2048, nThreads: 0 });
    let streamed = "";
    const stats = await platform.llm.generate(prompt, { maxTokens: 64, temperature: 0 }, (t) => (streamed += t));
    expect(stats.stoppedBy).toBe("eog");
    expect(streamed).toContain("[1]");
    expect(platform.llm.lastPrompt).toBe(prompt);
  });
});
