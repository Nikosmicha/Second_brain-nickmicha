export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

export const notFound = (what = "Δεν βρέθηκε") => new HttpError(404, what, "not_found");
export const forbidden = (why = "Δεν έχετε πρόσβαση") => new HttpError(403, why, "forbidden");
export const unauthorized = () => new HttpError(401, "Χρειάζεται σύνδεση", "unauthorized");
export const badRequest = (why: string) => new HttpError(400, why, "bad_request");
