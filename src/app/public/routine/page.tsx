import type { Metadata } from "next";
import { AlertTriangle, Landmark } from "lucide-react";
import { getPublicRoutineData } from "@/lib/public-routine";
import { parseRoutineSelection, projectRoutine, routineDayTabs } from "@/lib/routine-projection";
import { RoutineViewControls } from "@/components/routine-view-controls";
import { RoutineDocument } from "@/components/routine-document";
import { EMPTY_GRID } from "@/lib/time-grid";
import { ActiveTermUnavailable } from "@/lib/term-state";
import { RoutineUnavailable } from "@/components/routine-unavailable";
import { loadInstitutionHeader } from "@/lib/institution-store";
import { DEFAULT_INSTITUTION_HEADER } from "@/lib/institution-profile";
import { PublicInfoFooter } from "@/components/public-info-pages";
import { buildPublicPageMetadata } from "@/lib/site-metadata";

export const dynamic = "force-dynamic";
export const metadata: Metadata = buildPublicPageMetadata({
  title: "Official Class Routine",
  description: "Published class routine for the Department of Computer Science & Engineering at Pundra University of Science & Technology.",
  path: "/public/routine",
});

export default async function PublicRoutinePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  let data;
  try { data = await getPublicRoutineData(); }
  catch (error) {
    if (error instanceof ActiveTermUnavailable) return <RoutineUnavailable />;
    throw error;
  }
  const source = data?.source ?? null;
  let liveInstitution = DEFAULT_INSTITUTION_HEADER;
  try { liveInstitution = await loadInstitutionHeader(); } catch { /* fallback */ }
  const snapshotInstitution = data?.institution ?? liveInstitution;
  const selectionSource = source ?? { batches: [], meetings: [], timeGrid: EMPTY_GRID };
  const { selection } = parseRoutineSelection(await searchParams, selectionSource);
  // The chooser runs in the browser, so its data is in the page source: no student counts.
  const publicBatches = selectionSource.batches
    .filter((batch) => batch.stream === selection.stream)
    .map(({ id, stream, label }) => ({ id, stream, label }));

  return (
    <div className="paper-grain flex min-h-screen flex-col print:block">
      <header className="no-print border-b border-[var(--color-line)] bg-[var(--color-ink)]">
        <div className="mx-auto max-w-7xl px-4 py-3">
          <div className={`flex items-center gap-3 ${source ? "mb-3" : ""}`}>
            {liveInstitution.logoUrl ? (
              /* eslint-disable-next-line @next/next/no-img-element -- institution emblem */
              <img src={liveInstitution.logoUrl} alt="" className="h-8 w-8 rounded-md bg-white/95 object-contain p-0.5" />
            ) : (
              <span className="flex h-8 w-8 items-center justify-center rounded-md bg-[var(--color-gold)]/15 text-[var(--color-gold)]"><Landmark size={16} /></span>
            )}
            <div>
              <p className="font-display text-[15px] font-semibold text-white">Official Class Routine</p>
              <p className="text-[10.5px] text-white/50">{liveInstitution.departmentName} · public viewer</p>
            </div>
            {source?.versionNumber && <span className="ml-auto rounded-md border border-white/15 px-2.5 py-1 text-[10.5px] text-white/60">v{source.versionNumber}</span>}
          </div>
          {source && <RoutineViewControls selection={selection} days={routineDayTabs(selectionSource)} batches={publicBatches} exportPath="/public/routine/export" officialPath="/public/routine/official" dark />}
        </div>
      </header>
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6">
        {!source ? (
          <div className="rounded-lg border border-dashed border-[var(--color-line)] bg-white/60 p-10 text-center">
            <AlertTriangle size={22} className="mx-auto text-[var(--color-gold)]" />
            <h2 className="font-display mt-2 text-[19px] font-semibold">No published routine</h2>
            <p className="mt-1 text-[12.5px] text-muted">The department posts the class routine here once it has been reviewed and approved. Draft schedules are never shown here.</p>
          </div>
        ) : (
          <RoutineDocument projection={projectRoutine({ source, selection })} showValidation={false} institution={snapshotInstitution} />
        )}
      </main>
      <PublicInfoFooter />
    </div>
  );
}
