import { route } from "@/lib/api/handler";
import { requireMembership } from "@/lib/auth/dal";
import { syncMyData } from "@/lib/mydata/sync";
import { MyDataError } from "@/lib/mydata/client";
import { HttpError } from "@/lib/api/errors";

type P = { businessId: string };

export const maxDuration = 60;

export const POST = route<P>(async (_req, { params }) => {
  await requireMembership(params.businessId, "editor");
  try {
    return await syncMyData(params.businessId);
  } catch (err) {
    if (err instanceof MyDataError) throw new HttpError(502, err.message, "mydata");
    throw err;
  }
});
