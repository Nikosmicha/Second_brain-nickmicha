import { describe, expect, it } from "vitest";
import { baseName, fileNameFromTitle, InvalidPathError, normalizeVaultPath } from "../src/paths";

describe("normalizeVaultPath", () => {
  it("accepts normal relative paths and converts backslashes", () => {
    expect(normalizeVaultPath("Σπουδές\\Αστικό.md")).toBe("Σπουδές/Αστικό.md");
  });

  it.each([
    ["../secret.md"],
    ["a/../../b.md"],
    ["/etc/passwd"],
    ["C:/Windows/x.md"],
    ["a//b.md"],
    [".kos/index.sqlite"],
    ["con.md"],
    ["bad?.md"],
    [""],
  ])("rejects %s", (p) => {
    expect(() => normalizeVaultPath(p)).toThrow(InvalidPathError);
  });
});

describe("fileNameFromTitle", () => {
  it("keeps Greek and removes characters Windows forbids", () => {
    expect(fileNameFromTitle("Νομικά: Πρόσωπα / Σωματεία?")).toBe("Νομικά Πρόσωπα Σωματεία.md");
  });

  it("falls back for empty titles", () => {
    expect(fileNameFromTitle("   ")).toBe("Χωρίς τίτλο.md");
  });

  it("baseName strips folders and extension", () => {
    expect(baseName("a/b/Σημείωση.md")).toBe("Σημείωση");
  });
});
