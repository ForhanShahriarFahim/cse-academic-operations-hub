import Link from "next/link";
import { getOptionalActor } from "@/lib/auth";
import { GateLayout } from "@/components/account/gate-layout";
import { buttonClass } from "@/components/account/styles";
import { SignOutButton } from "@/components/login-button";

export const dynamic = "force-dynamic";
export const metadata = { title: "Access not granted" };

export default async function ForbiddenPage() {
  const actor = await getOptionalActor();
  return (
    <GateLayout
      eyebrow="Portal access"
      title="Access not granted"
      intro={
        actor
          ? `Signed in as ${actor.displayName} (${actor.email}). Your account does not have permission to view this area.`
          : "You do not have permission to view this area."
      }
      sideHeading="Internal tools require an active portal role."
      sideText="Roles and department access are assigned by the portal administrator in People & access. Students and visitors can view the published routine without signing in."
    >
      <p className="text-[13.5px] leading-relaxed text-ink-2">
        Contact the portal administrator if you need access, or sign out to switch accounts.
      </p>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        {actor ? (
          <SignOutButton variant="primary" />
        ) : (
          <Link href="/login" className={`${buttonClass.primary} inline-flex min-h-[42px] items-center`}>
            Sign in
          </Link>
        )}
        <Link href="/public/routine" className={`${buttonClass.secondary} inline-flex min-h-[42px] items-center`}>
          View the published routine
        </Link>
      </div>
    </GateLayout>
  );
}
