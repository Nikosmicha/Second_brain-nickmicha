import { describe, expect, it } from "vitest";
import { applyRate, parseAmount, toCents, formatEUR } from "@/lib/finance/money";

describe("parseAmount", () => {
  it.each([
    ["1.234,56", 123456],
    ["1,234.56", 123456],
    ["1234,5", 123450],
    ["-12,50 €", -1250],
    ["12,50-", -1250],
    ["(100,00)", -10000],
    ["1.234", 123400],
    ["1.234.567,89", 123456789],
    ["0,07", 7],
    ["24", 2400],
  ])("%s → %i cents", (input, cents) => {
    expect(parseAmount(input)).toBe(cents);
  });

  it("rejects text", () => {
    expect(parseAmount("abc")).toBeNull();
    expect(parseAmount("")).toBeNull();
    expect(() => toCents("x")).toThrow();
  });
});

describe("applyRate", () => {
  it("rounds half away from zero to the cent with integers only", () => {
    expect(applyRate(10000, 2400)).toBe(2400);
    expect(applyRate(1, 5000)).toBe(1); // 0.5 cent → 1
    expect(applyRate(-1, 5000)).toBe(-1);
    expect(applyRate(333, 2400)).toBe(80); // 79.92 → 80
    expect(applyRate(0, 2400)).toBe(0);
  });
  it("refuses floats", () => {
    expect(() => applyRate(10.5, 2400)).toThrow();
    expect(() => applyRate(100, 24.5)).toThrow();
  });
});

describe("formatEUR", () => {
  it("formats in Greek notation", () => {
    expect(formatEUR(123456).replace(/\s/g, " ")).toBe("1.234,56 €");
  });
});
