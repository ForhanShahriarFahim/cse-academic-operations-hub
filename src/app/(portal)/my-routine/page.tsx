import Link from "next/link";
import { EmptyNote, PageHeader } from "@/components/ui";
import { TeacherRoutineScreen } from "@/components/teacher-routine/screen";
import { getOptionalActor } from "@/lib/auth";
import { getPortalData } from "@/lib/data";
import { chooseRoutineSource, draftChangesFor, teacherRoutineFor, todayIndex } from "@/lib/teacher-routine-data";
import { loadClassChangeState } from "@/lib/class-change-store";
import { REASON_LABELS, UPCOMING_DAYS, teacherChanges, type TeacherChange } from "@/lib/class-changes";
import { fmtRange } from "@/lib/time";

const KIND: Record<TeacherChange["kind"], { label: string; tone: string }> = {
  cancelled: { label: "Cancelled", tone: "text-[var(--color-clay)]" }, makeup: { label: "Make-up", tone: "text-[var(--color-pine)]" },
  covering: { label: "Covering", tone: "text-[var(--color-pine)]" }, covered: { label: "Covered", tone: "text-[var(--color-gold-text)]" },
};
const shortDay = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }); };

/** RUT-05A: dated changes to this teacher's classes. The weekly grid and its print stay as they are. */
function UpcomingChanges({ changes, from }: { changes: TeacherChange[]; from: string }) {
  const who = (people: Array<{ shortCode: string }>) => people.map(p => p.shortCode).join(", ");
  return <section aria-labelledby="my-changes" className="no-print ruled mt-4 min-w-0 rounded-lg bg-white p-4">
    <h2 id="my-changes" className="font-display text-lg font-semibold">Changes in the next {UPCOMING_DAYS} days</h2>
    <p className="text-[12.5px] text-muted">From {shortDay(from)} · cancelled classes, make-ups and classes covered by or for you.</p>
    {changes.length ? <ul className="mt-2 text-[13px]">{changes.map(({ date, kind, entry }) => <li key={`${date}-${entry.key}`} className="border-t border-dotted border-[var(--color-line)] py-2 first:border-t-0 [overflow-wrap:anywhere]">
      <span className={`mr-1.5 inline-block rounded border border-current px-1.5 text-[10.5px] font-bold uppercase tracking-[0.05em] ${KIND[kind].tone}`}>{KIND[kind].label}</span>
      <strong>{shortDay(date)}</strong> · {fmtRange(entry.startMinutes, entry.endMinutes)} · {entry.courseCode} · {entry.audience}
      <span className="block text-[12.5px] text-muted">{kind === "cancelled" ? `${entry.cancellation?.reasonCategory ? REASON_LABELS[entry.cancellation.reasonCategory] : "Cancelled"}${entry.cancellation?.note ? `: ${entry.cancellation.note}` : ""}`
        : kind === "covering" ? `Substitute for ${who(entry.routineTeachers.filter(t => !entry.teachers.some(x => x.id === t.id)))} · ${entry.rooms.map(r => r.code).join(" / ")}`
        : kind === "covered" ? `Covered by ${who(entry.teachers.filter(t => !entry.routineTeachers.some(x => x.id === t.id)))}`
        : `${entry.rooms.map(r => r.code).join(" / ")}${entry.replaces ? ` · replaces ${shortDay(entry.replaces.classDate)}` : ""}`}</span>
    </li>)}</ul> : <p className="mt-2 text-[13px]">No dated changes to your classes.</p>}
  </section>;
}

export const dynamic = "force-dynamic";

export default async function MyRoutinePage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // getPortalData sends signed-out and unauthorised visitors away first.
  const data = await getPortalData();
  const actor = await getOptionalActor();
  const teacher = actor?.teacherId != null ? data.teachers.find((row) => row.id === actor.teacherId) : undefined;
  if (!teacher) {
    return (
      <div>
        <PageHeader context={`My routine · ${data.term.name}`} title="My routine" />
        <EmptyNote>
          Your account is not linked to a teacher record, so there is no routine to show.
          An administrator can link it in People &amp; access. You can still open any teacher&apos;s routine from{" "}
          <Link href="/teachers" className="font-medium text-[var(--color-pine)] underline underline-offset-2">Teachers</Link>.
        </EmptyNote>
      </div>
    );
  }
  const chosen = chooseRoutineSource(data, (await searchParams).source);
  const routine = teacherRoutineFor(data, chosen.source, teacher);
  const { ctx, today } = await loadClassChangeState(data);
  const changes = teacherChanges(ctx, teacher.id, today);
  return (<>
    <TeacherRoutineScreen
      routine={routine}
      kind={chosen.kind}
      hasPublished={chosen.hasPublished}
      basePath="/my-routine"
      draftChanges={draftChangesFor(data, chosen, teacher.id)}
      today={todayIndex()}
      printedAt={new Date().toISOString()}
      context={`My routine · ${data.term.name}`}
      intro={`${[teacher.designation, teacher.shortCode].filter(Boolean).join(" · ")}. ${chosen.kind === "published" ? "Your classes from the published routine." : "Your classes in the working draft."}`}
    />
    <UpcomingChanges changes={changes} from={today} />
  </>);
}
