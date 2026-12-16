import { redirect } from "next/navigation";
import { getSessionUser, hasAppAccess } from "@/lib/auth/dal";
import { Providers } from "@/components/providers";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!(await hasAppAccess(user))) redirect("/invite");
  return <Providers>{children}</Providers>;
}
