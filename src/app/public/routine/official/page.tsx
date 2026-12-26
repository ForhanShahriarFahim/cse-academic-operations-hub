import type { Metadata } from "next";
import Link from "next/link";
import { getPublicRoutineData } from "@/lib/public-routine";
import { buildOfficialRoutinePackage } from "@/lib/official-routine-package";
import { OfficialRoutinePackage } from "@/components/official-routine-package";
import { PrintPackageButton } from "@/components/print-package-button";
import { ActiveTermUnavailable } from "@/lib/term-state";
import { RoutineUnavailable } from "@/components/routine-unavailable";
import { PublicInfoFooter } from "@/components/public-info-pages";
import { buildPublicPageMetadata } from "@/lib/site-metadata";

export const dynamic = "force-dynamic";
export const metadata: Metadata = buildPublicPageMetadata({
  title: "Official Routine Package",
  description: "Printable official class routine package for the Department of Computer Science & Engineering at Pundra University of Science & Technology.",
  path: "/public/routine/official",
  noindex: true,
});

export default async function PublishedOfficialRoutinePage() {
  let data;
  try { data = await getPublicRoutineData(); }
  catch (error) {
    if (error instanceof ActiveTermUnavailable) return <RoutineUnavailable />;
    throw error;
  }
  const source = data?.source ?? null;
  if (!source || !data) {
    return (
      <div className="flex min-h-screen flex-col">
        <main className="mx-auto w-full max-w-3xl flex-1 p-8">
          <h1 className="font-display text-2xl font-bold">No published routine</h1>
          <p className="mt-2">The department posts the class routine here once it has been reviewed and approved. Draft schedules are never shown here.</p>
          <Link href="/public/routine" className="mt-4 inline-block rounded-md border border-[var(--color-line)] bg-white px-3 py-2 text-xs font-semibold">Back to viewer</Link>
        </main>
        <PublicInfoFooter maxWidthClass="max-w-3xl" />
      </div>
    );
  }
  const document = buildOfficialRoutinePackage({ source, metadata: data.metadata });
  return <div className="paper-grain min-h-screen py-5 print:bg-white print:py-0">
    <div className="no-print mx-auto mb-4 flex max-w-7xl items-center justify-between px-4">
      <div><h1 className="font-display text-xl font-bold">Official routine package</h1><p className="text-xs text-muted">HSC, Diploma, course offers, teachers, CRs and query contacts</p></div>
      <div className="flex gap-2"><Link href="/public/routine" className="rounded-md border border-[var(--color-line)] bg-white px-3 py-2 text-xs font-semibold">Back to viewer</Link><PrintPackageButton /></div>
    </div>
    <OfficialRoutinePackage document={document} institution={data.institution} />
    <PublicInfoFooter />
  </div>;
}
