import "server-only";
import { parseMyDataResponse, type MyDataPage } from "./parse";

export interface MyDataCredentials {
  userId: string;
  subscriptionKey: string;
}

const BASE = {
  production: "https://mydatapi.aade.gr/myDATA",
  sandbox: "https://mydataapidev.aade.gr",
} as const;

function ddmmyyyy(iso: string) {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

export class MyDataError extends Error {
  constructor(
    message: string,
    public status?: number,
  ) {
    super(message);
  }
}

/**
 * Fetches all pages of RequestDocs (documents others issued to the business: expenses) or
 * RequestTransmittedDocs (documents the business transmitted: income) for a date range.
 */
export async function fetchMyData(
  creds: MyDataCredentials,
  env: keyof typeof BASE,
  side: "received" | "transmitted",
  range: { from: string; to: string },
  maxPages = 50,
): Promise<MyDataPage> {
  const endpoint = side === "received" ? "RequestDocs" : "RequestTransmittedDocs";
  const all: MyDataPage = { invoices: [], cancelledMarks: [], next: null };
  let next: MyDataPage["next"] = null;
  for (let page = 0; page < maxPages; page++) {
    const url = new URL(`${BASE[env]}/${endpoint}`);
    url.searchParams.set("mark", "0");
    url.searchParams.set("dateFrom", ddmmyyyy(range.from));
    url.searchParams.set("dateTo", ddmmyyyy(range.to));
    if (next) {
      url.searchParams.set("nextPartitionKey", next.partitionKey);
      url.searchParams.set("nextRowKey", next.rowKey);
    }
    const res = await fetch(url, {
      headers: { "aade-user-id": creds.userId, "Ocp-Apim-Subscription-Key": creds.subscriptionKey },
      cache: "no-store",
      signal: AbortSignal.timeout(25_000),
    });
    if (res.status === 401 || res.status === 403) throw new MyDataError("Η ΑΑΔΕ απέρριψε τα στοιχεία σύνδεσης myDATA.", res.status);
    if (!res.ok) throw new MyDataError(`Η ΑΑΔΕ απάντησε με σφάλμα ${res.status}.`, res.status);
    const parsed = parseMyDataResponse(await res.text(), side);
    all.invoices.push(...parsed.invoices);
    all.cancelledMarks.push(...parsed.cancelledMarks);
    next = parsed.next;
    if (!next) break;
  }
  return all;
}
