import { getOptionalActor } from "@/lib/auth";
import { AboutView } from "@/components/public-info-pages";
import { PortalFrame } from "@/components/portal-frame";
import { DashboardView } from "@/components/dashboard-view";

export const dynamic = "force-dynamic";

/**
 * PUB-03 D-4: signed-out visitors land on the public About page;
 * signed-in staff land on the portal dashboard (and zero-role accounts redirect to `/forbidden`).
 */
export default async function HomePage() {
  const actor = await getOptionalActor();
  if (!actor) return <AboutView />;
  return (
    <PortalFrame actor={actor}>
      <DashboardView actor={actor} />
    </PortalFrame>
  );
}
