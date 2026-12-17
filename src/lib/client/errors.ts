export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

export const notFound = (what = "Δεν βρέθηκε") => new ApiError(404, what, "not_found");
export const badRequest = (why: string) => new ApiError(400, why, "bad_request");
