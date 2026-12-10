import type { HistoryEntry } from "@/lib/duty-store";
import { clock, shortDate } from "@/lib/class-changes";

const at = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
export const whenDone = at;

type Fields = { title?: string; description?: string | null; dueDate?: string; dueMinutes?: number | null; link?: unknown };
const dueText = (f: Fields) => f.dueDate ? `${shortDate(f.dueDate)}${f.dueMinutes != null ? ` ${clock(f.dueMinutes)}` : ""}` : "";

/** One audit event in words (D-7). */
export function historyWords(e: HistoryEntry): string {
  const d = (e.detail ?? {}) as { name?: string; teacherIds?: number[]; note?: string };
  switch (e.action) {
    case "duty.create": return "assigned the duty";
    case "duty.edit": return "changed the duty";
    case "duty.assignees_add": return `added ${d.teacherIds?.length ?? 0} ${d.teacherIds?.length === 1 ? "teacher" : "teachers"}`;
    case "duty.assignee_remove": return `removed ${d.name ?? "a teacher"}`;
    case "duty.done": return `marked it done${d.note ? ` (“${d.note}”)` : ""}`;
    case "duty.done_recorded": return `recorded it as done for ${d.name ?? "a teacher"}${d.note ? ` (“${d.note}”)` : ""}`;
    case "duty.undone": return `undid done for ${d.name ?? "a teacher"}`;
    case "duty.close": return "closed the duty";
    case "duty.reopen": return "reopened the duty";
    case "duty.cancel": return "cancelled the duty";
    default: return e.action;
  }
}

/** The fields an edit changed, before → after. */
export function editChanges(before: Fields | null, after: Fields | null): string[] {
  if (!before || !after) return [];
  const out: string[] = [];
  if (before.title !== after.title) out.push(`title “${before.title}” → “${after.title}”`);
  if (dueText(before) !== dueText(after)) out.push(`due ${dueText(before)} → ${dueText(after)}`);
  if ((before.description ?? "") !== (after.description ?? "")) out.push("description");
  if (JSON.stringify(before.link ?? null) !== JSON.stringify(after.link ?? null)) out.push("link");
  return out;
}

export function DutyHistory({ entries }: { entries: HistoryEntry[] }) {
  if (!entries.length) return <p className="px-4 py-3 text-[13px] text-muted">No history yet.</p>;
  return <ol className="px-4 py-1">{entries.map((e, n) => <li key={n} className="border-t border-dotted border-[var(--color-line)] py-2 text-[13px] first:border-t-0">
    <b>{e.actor}</b> {historyWords(e)}{e.action === "duty.edit" && editChanges(e.before as Fields, e.after as Fields).length ? `: ${editChanges(e.before as Fields, e.after as Fields).join("; ")}` : ""}
    {e.action === "duty.cancel" && typeof e.after?.reason === "string" ? `: “${e.after.reason}”` : ""}<span className="block text-[12px] text-muted">{at(e.at)}</span></li>)}</ol>;
}
