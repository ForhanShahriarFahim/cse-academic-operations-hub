import { redirect } from "next/navigation";
import { getOptionalActor } from "@/lib/auth";
import { PortalFrame } from "@/components/portal-frame";

export const dynamic = "force-dynamic";

export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const actor = await getOptionalActor();
  if (!actor) redirect("/login");
  return <PortalFrame actor={actor}>{children}</PortalFrame>;
}
