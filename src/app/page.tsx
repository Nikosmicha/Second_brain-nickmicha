import { redirect } from "next/navigation";

/** Single-user app: the home page is the app itself. */
export default function Home() {
  redirect("/app");
}
