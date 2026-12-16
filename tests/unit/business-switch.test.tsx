// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { makeQueryClient } from "@/components/providers";

/**
 * Switching from business A to business B must never show A's numbers under B's header, and must
 * leave nothing of A in the query cache. Uses the real business layout and overview page.
 */
const nav = { businessId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" };
vi.mock("next/navigation", () => ({
  useParams: () => ({ businessId: nav.businessId }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => `/app/b/${nav.businessId}`,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function overviewFor(id: string, availableCents: number) {
  return {
    businessId: id,
    vatRegime: "normal",
    sourceNote: "",
    asOf: "2026-12-16",
    fiscalYear: { from: "2026-01-01", to: "2026-12-31" },
    revenueCents: availableCents * 3,
    expensesCents: 1000,
    operatingProfitCents: availableCents * 2,
    socialSecurityAccruedCents: 0,
    taxableProfitCents: 0,
    estimatedTaxCents: 0,
    incomeTaxCents: 0,
    distributionTaxCents: 0,
    netProfitCents: availableCents,
    bankBalanceCents: availableCents,
    hasBankData: true,
    deductions: [],
    availableCashCents: availableCents,
    vatCurrent: { label: "Q4", dueDate: "2027-01-31", owedCents: 0, creditCents: 0 },
    needsReviewCount: 0,
    series: [],
    forecast: { startBalanceCents: 0, horizons: [{ days: 30, balanceCents: 0, lowestCents: 0, lowestOn: "2026-12-16" }], assumptions: [], upcoming: [] },
  };
}

let releaseB: (() => void) | null = null;

beforeEach(() => {
  window.localStorage.clear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url === "/api/businesses") {
        return json({
          businesses: [
            { id: A, name: "Αλφα Ατομική", afm: null, legal_form: "individual", is_demo: false, role: "owner", created_at: "1" },
            { id: B, name: "Βήτα ΙΚΕ", afm: null, legal_form: "ike", is_demo: false, role: "owner", created_at: "2" },
          ],
        });
      }
      if (url === "/api/me") return json({ user: { id: "u", email: "u@x", isAdmin: false }, access: true, ai: {} });
      if (url === `/api/businesses/${A}/overview`) return json(overviewFor(A, 111_111_11));
      if (url === `/api/businesses/${B}/overview`) {
        await new Promise<void>((r) => (releaseB = r)); // B's data arrives late
        return json(overviewFor(B, 222_222_22));
      }
      return new Response("{}", { status: 404 });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("business switch", () => {
  it("shows no data of the previous business while the next one loads, and purges its cache", async () => {
    const { default: Layout } = await import("@/app/app/b/[businessId]/layout");
    const { default: Overview } = await import("@/app/app/b/[businessId]/page");
    const client = makeQueryClient();
    const tree = () => (
      <QueryClientProvider client={client}>
        <Layout>
          <Overview />
        </Layout>
      </QueryClientProvider>
    );

    nav.businessId = A;
    const { rerender, container } = render(tree());
    await screen.findAllByText(/111\.111,11/);
    expect(screen.getAllByText("Αλφα Ατομική").length).toBeGreaterThan(0);

    nav.businessId = B;
    rerender(tree());

    // While B is loading: B's name in the header, A's numbers nowhere on the screen.
    await screen.findAllByText("Βήτα ΙΚΕ");
    expect(container.textContent).not.toMatch(/111\.111,11/);
    expect(container.querySelector('[data-business]')?.getAttribute("data-business")).toBe(B);

    // Nothing belonging to A remains in the query cache.
    await waitFor(() => {
      const keys = client.getQueryCache().getAll().map((q) => q.queryKey);
      expect(keys.some((k) => k[0] === "business" && k[1] === A)).toBe(false);
    });

    await act(async () => {
      releaseB?.();
    });
    await screen.findAllByText(/222\.222,22/);
    expect(container.textContent).not.toMatch(/111\.111,11/);
    expect(window.localStorage.getItem("tameio:last-business")).toBe(B);
  });

  it("ignores a response whose business id does not match the URL", async () => {
    const { default: Overview } = await import("@/app/app/b/[businessId]/page");
    const client = makeQueryClient();
    // Simulate a stale entry: cache under B's key holds A's payload.
    client.setQueryData(["business", B, "overview"], overviewFor(A, 333_333_33));
    nav.businessId = B;
    const { container } = render(
      <QueryClientProvider client={client}>
        <Overview />
      </QueryClientProvider>,
    );
    expect(container.textContent).not.toMatch(/333\.333,33/);
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    await act(async () => releaseB?.());
  });
});
