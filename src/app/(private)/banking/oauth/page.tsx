import { notFound } from "next/navigation";
import { isOwner } from "@/lib/banking/access";
import OAuthResume from "@/components/banking/OAuthResume";

export const metadata = { title: "Connecting bank" };

// Banks that use OAuth send you back here after you approve access on the bank's own site.
export default async function OAuthReturnPage() {
  if (!(await isOwner())) notFound();
  return <OAuthResume />;
}
