import { describe, expect, it } from "vitest";
import { detectColumns, parseDate, parseStatement } from "@/lib/bank/statement";
import { findRule, matchDocument, type Rule } from "@/lib/rules";
import { parseMyDataResponse } from "@/lib/mydata/parse";
import { validateOcr } from "@/lib/ai/ocr";
import { amountsIn, ungroundedAmounts } from "@/lib/ai/grounding";

describe("bank statements", () => {
  it("reads a Greek export with debit/credit columns and junk rows above the header", () => {
    const rows = [
      ["Λογαριασμός", "GR12 0110 ..."],
      [],
      ["Ημερομηνία", "Αιτιολογία", "Χρέωση", "Πίστωση", "Υπόλοιπο"],
      ["03/02/2026", "ΕΜΒΑΣΜΑ ΑΠΟ ΠΕΛΑΤΗ", "", "1.240,00", "5.000,00"],
      ["05/02/2026", "ΠΛΗΡΩΜΗ ΔΕΗ", "76,32", "", "4.923,68"],
      ["Σύνολο", "", "76,32", "1.240,00", ""],
    ];
    const parsed = parseStatement(rows);
    expect(parsed.rows).toEqual([
      { bookedOn: "2026-02-03", description: "ΕΜΒΑΣΜΑ ΑΠΟ ΠΕΛΑΤΗ", amountCents: 124000 },
      { bookedOn: "2026-02-05", description: "ΠΛΗΡΩΜΗ ΔΕΗ", amountCents: -7632 },
    ]);
    expect(parsed.skipped).toBe(1);
  });

  it("reads a signed amount column with a Χ/Π marker", () => {
    const rows = [
      ["Ημ/νία Κίνησης", "Περιγραφή", "Ποσό", "Χ/Π"],
      ["2026-03-01", "ΑΓΟΡΑ ΚΑΡΤΑΣ", "12,50", "Χ"],
      ["2026-03-02", "ΚΑΤΑΘΕΣΗ", "100", "Π"],
    ];
    expect(parseStatement(rows).rows.map((r) => r.amountCents)).toEqual([-1250, 10000]);
  });

  it("refuses a file without recognisable columns", () => {
    expect(detectColumns([["a", "b"], ["1", "2"]])).toBeNull();
    expect(() => parseStatement([["x"]])).toThrow();
  });

  it("parses dates strictly", () => {
    expect(parseDate("31/12/26")).toBe("2026-12-31");
    expect(parseDate("31/02/2026")).toBeNull();
    expect(parseDate("2026-1-5")).toBe("2026-01-05");
  });
});

describe("rules and matching", () => {
  const rules: Rule[] = [
    { id: "1", direction: "expense", match_type: "text", pattern: "ΔΕΗ", category_id: "energy" },
    { id: "2", direction: "expense", match_type: "text", pattern: "ΔΕΗ ΡΕΥΜΑ ΓΡΑΦΕΙΟΥ", category_id: "office" },
    { id: "3", direction: "expense", match_type: "afm", pattern: "094019245", category_id: "afm-cat" },
  ];
  it("prefers an AFM rule, then the longest matching text, ignoring accents and case", () => {
    expect(findRule(rules, { direction: "expense", afm: "094019245", text: "ΔΕΗ" })?.category_id).toBe("afm-cat");
    expect(findRule(rules, { direction: "expense", text: "Πληρωμή δεη ρεύμα γραφείου" })?.category_id).toBe("office");
    expect(findRule(rules, { direction: "income", text: "ΔΕΗ" })).toBeNull();
  });

  it("matches a payment to exactly one open invoice", () => {
    const docs = [
      { id: "a", direction: "income" as const, issue_date: "2026-02-01", total_cents: 124000, paid: false },
      { id: "b", direction: "income" as const, issue_date: "2026-02-10", total_cents: 50000, paid: false },
      { id: "c", direction: "income" as const, issue_date: "2026-02-11", total_cents: 50000, paid: false },
    ];
    expect(matchDocument({ bookedOn: "2026-02-20", amountCents: 124000 }, docs)).toBe("a");
    expect(matchDocument({ bookedOn: "2026-02-20", amountCents: -124000 }, docs)).toBeNull(); // wrong direction
    expect(matchDocument({ bookedOn: "2026-02-20", amountCents: 50000 }, docs)).toBeNull(); // ambiguous
    expect(matchDocument({ bookedOn: "2026-06-30", amountCents: 124000 }, docs)).toBeNull(); // too late
  });
});

describe("myDATA parser", () => {
  const xml = `<?xml version="1.0" encoding="utf-8"?>
  <RequestedDoc xmlns="http://www.aade.gr/myDATA/invoice/v1.0">
    <continuationToken><nextPartitionKey>P1</nextPartitionKey><nextRowKey>R1</nextRowKey></continuationToken>
    <invoicesDoc>
      <invoice>
        <uid>X</uid><mark>400000000001</mark>
        <issuer><vatNumber>094019245</vatNumber><country>GR</country><branch>0</branch><name>ΔΕΗ Α.Ε.</name></issuer>
        <counterpart><vatNumber>123456789</vatNumber><country>GR</country><branch>0</branch></counterpart>
        <invoiceHeader><series>Α</series><aa>55</aa><issueDate>2026-02-03</issueDate><invoiceType>1.1</invoiceType><currency>EUR</currency></invoiceHeader>
        <invoiceDetails><lineNumber>1</lineNumber><netValue>100.00</netValue><vatCategory>1</vatCategory><vatAmount>24.00</vatAmount></invoiceDetails>
        <invoiceDetails><lineNumber>2</lineNumber><netValue>50.00</netValue><vatCategory>3</vatCategory><vatAmount>3.00</vatAmount></invoiceDetails>
        <invoiceSummary><totalNetValue>150.00</totalNetValue><totalVatAmount>27.00</totalVatAmount><totalGrossValue>177.00</totalGrossValue></invoiceSummary>
      </invoice>
      <invoice>
        <mark>400000000002</mark>
        <issuer><vatNumber>999999999</vatNumber></issuer>
        <invoiceHeader><series>Π</series><aa>3</aa><issueDate>2026-02-04</issueDate><invoiceType>5.1</invoiceType></invoiceHeader>
        <invoiceDetails><lineNumber>1</lineNumber><netValue>10.00</netValue><vatCategory>1</vatCategory><vatAmount>2.40</vatAmount></invoiceDetails>
        <invoiceSummary><totalNetValue>10.00</totalNetValue><totalVatAmount>2.40</totalVatAmount><totalGrossValue>12.40</totalGrossValue></invoiceSummary>
      </invoice>
    </invoicesDoc>
    <cancelledInvoicesDoc><cancelledInvoice><invoiceMark>400000000009</invoiceMark><cancellationMark>1</cancellationMark></cancelledInvoice></cancelledInvoicesDoc>
  </RequestedDoc>`;

  it("maps received documents to expenses with per-rate VAT and credit notes as negatives", () => {
    const page = parseMyDataResponse(xml, "received");
    expect(page.next).toEqual({ partitionKey: "P1", rowKey: "R1" });
    expect(page.cancelledMarks).toEqual(["400000000009"]);
    const [inv, credit] = page.invoices;
    expect(inv).toMatchObject({ mark: "400000000001", direction: "expense", counterpartyAfm: "094019245", counterpartyName: "ΔΕΗ Α.Ε.", netCents: 15000, vatCents: 2700, number: "55" });
    expect(inv.vatBreakdown).toEqual([
      { rateBp: 2400, netCents: 10000, vatCents: 2400 },
      { rateBp: 600, netCents: 5000, vatCents: 300 },
    ]);
    expect(credit).toMatchObject({ netCents: -1000, vatCents: -240 });
  });

  it("maps transmitted documents to income with the counterpart as customer", () => {
    const [inv] = parseMyDataResponse(xml, "transmitted").invoices;
    expect(inv).toMatchObject({ direction: "income", counterpartyAfm: "123456789" });
  });
});

describe("OCR validation", () => {
  it("accepts a consistent receipt and decides direction from the business AFM", () => {
    const d = validateOcr(
      {
        issuer_name: "Χαρτοπωλείο",
        issuer_afm: "EL 800000108",
        recipient_afm: "123456789",
        doc_kind: "invoice",
        issue_date: "05/03/2026",
        lines: [{ net: "100,00", vat_rate_percent: "24", vat: "24,00" }],
        total_net: "100,00",
        total_vat: "24,00",
        total_gross: "124,00",
      },
      "123456789",
    );
    expect(d).toMatchObject({ direction: "expense", counterparty_afm: "800000108", net_cents: 10000, vat_cents: 2400, issue_date: "2026-03-05", confident: true });
  });

  it("flags totals that do not add up and never trusts the model's arithmetic", () => {
    const d = validateOcr({ issuer_afm: "800000108", issue_date: "2026-03-05", total_net: "100,00", total_vat: "24,00", total_gross: "130,00", lines: [] }, null);
    expect(d.confident).toBe(false);
    expect(d.warnings.join(" ")).toMatch(/σύνολο/);
  });

  it("turns a credit note negative and recognises an income document", () => {
    const d = validateOcr({ issuer_afm: "123456789", recipient_afm: "800000011", doc_kind: "credit_note", issue_date: "2026-03-05", total_net: "10,00", total_vat: "2,40", total_gross: "12,40" }, "123456789");
    expect(d).toMatchObject({ direction: "income", net_cents: -1000, vat_cents: -240, counterparty_afm: "800000011" });
  });
});

describe("assistant grounding", () => {
  it("finds amounts that no tool produced", () => {
    const tools = [JSON.stringify({ ΦΠΑ: "1.234,56 €", φόρος: "880,00 €" })];
    expect(amountsIn("Πληρώνεις 1.234,56 € και 880 €")).toEqual(["1234,56", "880,00"]);
    expect(ungroundedAmounts("ΦΠΑ 1.234,56 € και φόρος 880,00 €", tools)).toEqual([]);
    expect(ungroundedAmounts("Σύνολο 2.114,56 €", tools)).toEqual(["2114,56"]);
  });
});
