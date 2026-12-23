import Link from "next/link";
import { redirect } from "next/navigation";
import { SuggestionWorkspace } from "@/components/auto-schedule-panel";
import { TermWriteProvider } from "@/components/term-write-context";
import { Notice, PageHeader } from "@/components/ui";
import { can, getOptionalActor } from "@/lib/auth";
import { getSuggestionPage } from "@/lib/routine-suggestion-store";

export const dynamic = "force-dynamic";

export default async function SuggestedPlacementsPage() {
  const actor = await getOptionalActor();
  if (!actor) redirect("/login?next=" + encodeURIComponent("/routine/auto"));
  if (!await can(actor, "run_auto_schedule")) redirect("/forbidden");
  const data = await getSuggestionPage(actor);

  return <TermWriteProvider value={data.writeContext}><div className="mx-auto max-w-[1100px] min-w-0">
    <Link className="text-sm underline" href="/routine">← Routine builder</Link>
    <PageHeader context={`Routine · ${data.term.name}`} title="Suggested placements"
      description="A free day, period and room for each class that has none yet. Classes already placed are never moved." />
    {!data.hasGroups && <Notice className="mb-5" title="No class groups yet">Suggestions need class groups with a teacher and weekly minutes. <Link className="underline" href={`/terms/${data.term.id}/groups`}>Open this term&apos;s class groups</Link>.</Notice>}
    <SuggestionWorkspace termId={data.term.id} termName={data.term.name} plan={data.plan} fingerprint={data.fingerprint} placed={data.placed} last={data.last} />
  </div></TermWriteProvider>;
}
