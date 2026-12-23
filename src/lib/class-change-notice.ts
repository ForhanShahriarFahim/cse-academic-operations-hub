/**
 * RUT-05B change notice (spec D-4): one loader for the screen, the A4 print and
 * the CSV, so all three show the same rows for the same choices.
 */
import type { PortalData } from "./data";
import { loadClassChangeState } from "./class-change-store";
import { NOTICE_CSV_HEADERS, audienceLabel, noticeCsvRows, noticeRows, parseNoticeQuery, type Notice, type NoticeQuery } from "./class-changes";
import { csvCell } from "./routine-csv";

export interface NoticeChoice { id: number; label: string }
export interface NoticeState {
  term: { name: string; startDate: string; endDate: string };
  today: string;
  query: Partial<NoticeQuery>;
  errors: Record<string, string>;
  notice: Notice | null;
  batches: NoticeChoice[];
  teachers: NoticeChoice[];
  /** "All changes", "CSE 31A" or "Teacher MKH". */
  scope: string;
}

export async function loadNotice(data: PortalData, raw: Record<string, unknown>): Promise<NoticeState> {
  const { ctx, today } = await loadClassChangeState(data);
  const fallback = today < ctx.term.startDate ? ctx.term.startDate : today > ctx.term.endDate ? ctx.term.endDate : today;
  const parsed = parseNoticeQuery(raw, ctx.term, fallback);
  const batches = [...new Map(ctx.groups.flatMap(g => g.audiences).map(a => [a.batchId, { id: a.batchId, label: audienceLabel([a], null) }])).values()]
    .sort((a, b) => a.label.localeCompare(b.label));
  const teachers = ctx.teachers.filter(t => t.status === "active").map(t => ({ id: t.id, label: `${t.shortCode} · ${t.fullName}` })).sort((a, b) => a.label.localeCompare(b.label));
  const errors = parsed.ok ? {} : { ...parsed.errors };
  const query = parsed.value;
  if (query.batchId != null && !batches.some(b => b.id === query.batchId)) errors.batch = "Choose a listed batch.";
  if (query.teacherId != null && !teachers.some(t => t.id === query.teacherId)) errors.teacher = "Choose a listed teacher.";
  const ok = parsed.ok && !Object.keys(errors).length;
  const scope = query.batchId != null ? batches.find(b => b.id === query.batchId)?.label ?? "Batch"
    : query.teacherId != null ? `Teacher ${ctx.teachers.find(t => t.id === query.teacherId)?.shortCode ?? ""}`.trim() : "All changes";
  return { term: { name: ctx.term.name, startDate: ctx.term.startDate, endDate: ctx.term.endDate }, today, query, errors,
    notice: ok ? noticeRows(ctx, query as NoticeQuery) : null, batches, teachers, scope };
}

/** Starts with the UTF-8 mark, like the other exports, so that Excel shows "–" and Bangla text correctly. */
export function noticeCsv(notice: Notice): string {
  return "\uFEFF" + [[...NOTICE_CSV_HEADERS], ...noticeCsvRows(notice)].map(row => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export function noticeFilename(query: NoticeQuery): string {
  const scope = query.batchId != null ? `-batch-${query.batchId}` : query.teacherId != null ? `-teacher-${query.teacherId}` : "";
  return `class-change-notice-${query.from}${query.to !== query.from ? `-to-${query.to}` : ""}${scope}.csv`;
}

/** Query string for links between the screen, print and CSV. */
export function noticeHref(path: string, query: Partial<NoticeQuery>): string {
  const params = new URLSearchParams();
  if (query.from) params.set("from", query.from);
  if (query.to && query.to !== query.from) params.set("to", query.to);
  if (query.batchId != null) params.set("batch", String(query.batchId));
  if (query.teacherId != null) params.set("teacher", String(query.teacherId));
  if (query.pagePerBatch) params.set("pages", "batch");
  const text = params.toString();
  return text ? `${path}?${text}` : path;
}
