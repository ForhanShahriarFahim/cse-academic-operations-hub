import Link from "next/link";
import { redirect } from "next/navigation";
import { buttonClass, inputClass } from "@/components/account/styles";
import { CarryWorkspace } from "@/components/routine-carry/carry-workspace";
import { TermWriteProvider } from "@/components/term-write-context";
import { Notice, PageHeader } from "@/components/ui";
import { can, getOptionalActor } from "@/lib/auth";
import { groupInteger } from "@/lib/class-group-records";
import { getCarryPage } from "@/lib/routine-carry-store";

export const dynamic = "force-dynamic";

export default async function CopyClassTimesPage({ searchParams }: { searchParams: Promise<{ source?: string | string[] }> }) {
  const { source } = await searchParams;
  const actor = await getOptionalActor();
  if (!actor) redirect("/login?next=" + encodeURIComponent("/routine/copy-term"));
  if (!await can(actor, "manage_routine")) redirect("/forbidden");
  const data = await getCarryPage(actor, source === undefined ? null : groupInteger(source) ?? 0);
  const groups = `/terms/${data.term.id}/groups`;

  return <TermWriteProvider value={data.writeContext}><div className="mx-auto max-w-[1100px] min-w-0">
    <Link className="text-sm underline" href="/routine">← Routine builder</Link>
    <PageHeader context={`Routine · ${data.term.name}`} title="Copy class times from an earlier term"
      description="Copies the day, time and room of each class whose class group was carried over. Nothing is published." />
    {!data.sources.length
      ? <Notice title="No earlier term">There is no earlier active or completed term to copy from. Place classes in the <Link className="underline" href="/routine">Routine builder</Link>.</Notice>
      : <form method="get" className="mb-5 flex flex-wrap items-end gap-3">
        <div className="min-w-0">
          <label htmlFor="carry-source" className="mb-1 block text-sm font-semibold">Copy from</label>
          <select id="carry-source" name="source" className={inputClass} defaultValue={data.source?.id ?? ""} required>
            {!data.source && <option value="">Choose an earlier term</option>}
            {data.sources.map((term) => <option key={term.id} value={term.id}>{term.name} · {term.status}</option>)}
          </select>
        </div>
        <button className={buttonClass.secondary}>Show classes</button>
      </form>}
    {data.sources.length > 0 && !data.source && <Notice title="Term unavailable">Choose an earlier term from the list.</Notice>}
    {data.review && data.source && <>
      {!data.review.hasGroups && <Notice className="mb-5" title="No class groups yet">Class times are copied into class groups. <Link className="underline" href={`${groups}/start`}>Start this term&apos;s class groups</Link> first.</Notice>}
      <CarryWorkspace termId={data.term.id} termName={data.term.name} sourceId={data.source.id} sourceName={data.source.name} review={data.review} copy={data.copy} />
    </>}
  </div></TermWriteProvider>;
}
