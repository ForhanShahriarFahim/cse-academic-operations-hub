import Link from "next/link";
import { redirect } from "next/navigation";
import { RoutineContactsForm } from "@/components/routine-contacts-form";
import { TermWriteProvider } from "@/components/term-write-context";
import { PageHeader } from "@/components/ui";
import { can, getOptionalActor } from "@/lib/auth";
import { getRoutineContactsPage } from "@/lib/routine-contacts-store";

export const dynamic = "force-dynamic";

export default async function RoutineContactsPage() {
  const actor = await getOptionalActor();
  if (!actor) redirect("/login?next=" + encodeURIComponent("/routine/contacts"));
  if (!await can(actor, "manage_routine") || !await can(actor, "view_private_contacts")) redirect("/forbidden");
  const { writeContext, term, ...contacts } = await getRoutineContactsPage();
  return <TermWriteProvider value={writeContext}><div className="mx-auto max-w-[1100px] min-w-0">
    <Link className="text-sm underline" href="/publications">← Publications</Link>
    <PageHeader context={`Routine · ${term.name}`} title="Routine contacts"
      description={<>The people printed on the last page of the official routine. Nothing is public until the routine is approved and published. Teachers&apos; numbers are on each <Link className="underline" href="/teachers">teacher&apos;s page</Link>.</>} />
    <RoutineContactsForm {...contacts} />
  </div></TermWriteProvider>;
}
