import { describe, expect, it } from "vitest";
import { buildFtsQuery, makeSnippet, normalizeForSearch, searchTerms, termPrefix } from "../src/greek";

describe("normalizeForSearch", () => {
  it("removes Greek accents and diaeresis, lowercases, folds final sigma", () => {
    expect(normalizeForSearch("Σωματείο")).toBe("σωματειο");
    expect(normalizeForSearch("ΣΩΜΑΤΕΊΟ")).toBe("σωματειο");
    expect(normalizeForSearch("Ένωση")).toBe("ενωση");
    expect(normalizeForSearch("προσωπικότητας")).toBe("προσωπικοτητασ");
    expect(normalizeForSearch("Πρωτεΐνη ϊ ΰ")).toBe("πρωτεινη ι υ");
  });

  it("keeps Latin text searchable too", () => {
    expect(normalizeForSearch("Café NOTES")).toBe("cafe notes");
  });
});

describe("buildFtsQuery", () => {
  it("returns null for queries without words", () => {
    expect(buildFtsQuery("  ?!  ")).toBeNull();
  });

  it("turns words into quoted prefix terms", () => {
    expect(buildFtsQuery("νομικής προσωπικότητας")).toBe('"νομικ"* "προσωπικοτη"*');
  });

  it("keeps numbers exact and short words whole", () => {
    expect(searchTerms("ΑΚ 61")).toEqual(["ακ", "61"]);
    expect(buildFtsQuery("ΑΚ 61")).toBe('"ακ"* "61"*');
    expect(termPrefix("ενωση")).toBe("ενωσ");
  });

  it("in 'any' mode drops filler words and joins with OR", () => {
    expect(buildFtsQuery("Πόσα πρόσωπα χρειάζεται ένα σωματείο;", "any")).toBe('"προσω"* OR "χρειαζε"* OR "σωματ"*');
    expect(buildFtsQuery("τι είναι;", "any")).toBe('"τι"* OR "εινα"*');
  });

  it("never lets quotes break the expression", () => {
    expect(buildFtsQuery('a"b OR c')).toBe('"a"* "b"* "or"* "c"*');
  });
});

describe("makeSnippet", () => {
  it("highlights the original accented text", () => {
    const parts = makeSnippet("Το Σωματείο είναι ένωση προσώπων.", "σωματειο");
    const hit = parts.find((p) => p.hit);
    expect(hit?.text).toBe("Σωματείο");
    expect(parts.map((p) => p.text).join("")).toContain("Σωματείο είναι");
  });

  it("returns the start of the text when nothing matches", () => {
    expect(makeSnippet("Καθόλου", "xyz")).toEqual([{ text: "Καθόλου", hit: false }]);
  });
});
