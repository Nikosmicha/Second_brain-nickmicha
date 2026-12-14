import { describe, expect, it } from "vitest";
import { assembleNotesContext, buildChatMlPrompt, buildNotesQuestion, stripThinking } from "../src/prompt";
import { parseNote } from "../src/markdown";

describe("buildChatMlPrompt", () => {
  it("formats ChatML and switches thinking off by default", () => {
    const prompt = buildChatMlPrompt([
      { role: "system", content: "Σύστημα" },
      { role: "user", content: "Γεια" },
    ]);
    expect(prompt).toBe(
      "<|im_start|>system\nΣύστημα<|im_end|>\n<|im_start|>user\nΓεια<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n",
    );
  });

  it("can leave thinking on", () => {
    expect(buildChatMlPrompt([{ role: "user", content: "x" }], { thinking: true }).endsWith("assistant\n")).toBe(true);
  });
});

describe("stripThinking", () => {
  it("removes finished and unfinished think blocks", () => {
    expect(stripThinking("<think>σκέψη</think>\n\nΑπάντηση")).toBe("Απάντηση");
    expect(stripThinking("<think>ακόμα σκέφτεται")).toBe("");
  });
});

describe("assembleNotesContext", () => {
  const contents = new Map([
    ["a.md", "Α".repeat(3000)],
    ["b.md", "Β".repeat(3000)],
    ["c.md", "Γ".repeat(3000)],
  ]);
  const hits = [
    { path: "a.md", title: "A" },
    { path: "missing.md", title: "X" },
    { path: "b.md", title: "B" },
    { path: "c.md", title: "C" },
  ];

  it("numbers sources in order, skips missing ones and respects the budget", () => {
    const sources = assembleNotesContext(hits, contents, 6500);
    expect(sources.map((s) => [s.n, s.path])).toEqual([
      [1, "a.md"],
      [2, "b.md"],
      [3, "c.md"],
    ]);
    const total = sources.reduce((sum, s) => sum + s.text.length, 0);
    expect(total).toBeLessThanOrEqual(6500 + 1);
    expect(sources[2]!.text.endsWith("…")).toBe(true);
  });

  it("asks the model not to invent when nothing was found", () => {
    const msgs = buildNotesQuestion("Τι είναι;", []);
    expect(msgs[1]!.content).toContain("μην επινοήσεις");
  });

  it("puts numbered sources in the question", () => {
    const msgs = buildNotesQuestion("Τι είναι;", [{ n: 1, path: "a.md", title: "Σωματείο", text: "Ένωση 20 προσώπων" }]);
    expect(msgs[1]!.content).toContain("[1] Σωματείο\nΈνωση 20 προσώπων");
  });
});

describe("parseNote", () => {
  it("splits frontmatter and finds the first heading", () => {
    const p = parseNote("x/Αρχείο.md", "---\nstatus: Active\n---\n# Τίτλος\n\nΚείμενο");
    expect(p.frontmatter).toBe("status: Active");
    expect(p.title).toBe("Τίτλος");
    expect(parseNote("a.md", "# Α\n\n## Β ##\nκείμενο\n### Γ").headings).toEqual(["Α", "Β", "Γ"]);
    expect(p.body.startsWith("# Τίτλος")).toBe(true);
  });

  it("falls back to the file name", () => {
    expect(parseNote("Φάκελος/Σημείωση.md", "κείμενο χωρίς τίτλο").title).toBe("Σημείωση");
  });
});
