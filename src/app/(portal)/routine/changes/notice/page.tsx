import Link from "next/link";
import { PrintedAt } from "@/components/class-changes/printed-at";
import { PrintRoutineButton } from "@/components/teacher-routine/print-button";
import { PageHeader } from "@/components/ui";
import { getPortalData } from "@/lib/data";
import { loadNotice, noticeHref } from "@/lib/class-change-notice";
import { CHANGE_KIND_LABELS, NOTICE_MAX_DAYS, shortDate, type NoticeRow } from "@/lib/class-changes";
import { loadInstitutionHeader } from "@/lib/institution-store";
import { fmtDate } from "@/lib/time";
import styles from "./notice.module.css";

export const dynamic = "force-dynamic";

const control = "mt-1 block w-full min-h-11 rounded-md border border-[#818f83] bg-white px-2.5 py-2 text-[13px] font-normal";

/** RUT-05B change notice (D-4): screen preview, A4 print and CSV from the same rows. Notes, recorders, withdrawn and Needs review changes are left out. */
export default async function ChangeNoticePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const raw = Object.fromEntries(Object.entries(await searchParams).filter(([, v]) => typeof v === "string")) as Record<string, string>;
  const state = await loadNotice(await getPortalData(), raw);
  const institution = await loadInstitutionHeader();
  const { term, query, errors, notice, batches, teachers, scope } = state;
  const generated = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka" }).format(new Date());
  const range = query.from && query.to ? query.from === query.to ? fmtDate(query.from) : `${fmtDate(query.from)} to ${fmtDate(query.to)}` : "";
  const err = (field: string) => errors[field] ? <span id={`notice-${field}-error`} role="alert" className="mt-1 block text-[12px] font-semibold text-[var(--color-clay)]">{errors[field]}</span> : null;
  const invalid = (field: string) => errors[field] ? { "aria-invalid": true, "aria-describedby": `notice-${field}-error` } as const : {};
  // One sheet, or one sheet per batch when asked.
  const sheets: { batch: string | null; rows: NoticeRow[] }[] = !notice ? [] : query.pagePerBatch && notice.rows.length
    ? [...new Set(notice.rows.map(r => r.batch))].map(batch => ({ batch, rows: notice.rows.filter(r => r.batch === batch) }))
    : [{ batch: null, rows: notice.rows }];

  return <div className="min-w-0 space-y-4">
    <div className="no-print min-w-0 space-y-3">
      <Link href={`/routine/changes${query.from ? `?date=${query.from}` : ""}`} className="text-sm font-semibold underline">← Class changes</Link>
      <PageHeader context={`Routine · Class changes · ${term.name}`} title="Change notice"
        description={`Cancellations, make-ups and substitutes for one date or up to ${NOTICE_MAX_DAYS} days, ready to print on A4 or download as CSV. Notes and changes that need review are never included.`}
        actions={notice ? <div className="flex flex-wrap gap-2"><PrintRoutineButton label="Print or save as PDF" />
          <a href={noticeHref("/routine/changes/notice/export", query)} className="inline-flex min-h-9 items-center rounded-md border border-[var(--color-pine)] bg-white px-3.5 text-[13.5px] font-medium text-[var(--color-pine)] max-sm:w-full max-sm:justify-center">Download CSV</a></div> : null} />
      <form action="/routine/changes/notice" className="ruled grid min-w-0 gap-3 rounded-lg bg-white p-3 sm:grid-cols-2 lg:grid-cols-[auto_auto_minmax(0,1fr)_minmax(0,1fr)_auto_auto]" noValidate>
        <label className="text-[12px] font-semibold text-muted">From<input name="from" type="date" defaultValue={query.from ?? raw.from} min={term.startDate} max={term.endDate} className={control} {...invalid("from")} />{err("from")}</label>
        <label className="text-[12px] font-semibold text-muted">To (up to {NOTICE_MAX_DAYS} days)<input name="to" type="date" defaultValue={query.to ?? raw.to} min={term.startDate} max={term.endDate} className={control} {...invalid("to")} />{err("to")}</label>
        <label className="min-w-0 text-[12px] font-semibold text-muted">Batch<select name="batch" defaultValue={raw.batch ?? ""} className={control} {...invalid("batch")}><option value="">All batches</option>
          {batches.map(b => <option key={b.id} value={b.id}>{b.label}</option>)}</select>{err("batch")}</label>
        <label className="min-w-0 text-[12px] font-semibold text-muted">Or teacher<select name="teacher" defaultValue={raw.teacher ?? ""} className={control} {...invalid("teacher")}><option value="">All teachers</option>
          {teachers.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}</select>{err("teacher")}</label>
        <label className="flex min-h-11 items-center gap-2 self-end text-[13px] font-semibold"><input type="checkbox" name="pages" value="batch" defaultChecked={!!query.pagePerBatch} className="h-5 w-5 accent-[var(--color-pine)]" />One page per batch</label>
        <div className="flex items-end"><button type="submit" className="inline-flex min-h-11 w-full items-center justify-center rounded-md border border-[var(--color-pine)] bg-[var(--color-pine)] px-3 text-[13px] font-semibold text-white">Show</button></div>
      </form>
      {notice && notice.needsReview > 0 && <p role="status" className="border-l-4 border-[var(--color-gold)] bg-[var(--color-gold-tint)] px-3 py-2 text-[12.5px]">
        <strong>{notice.needsReview} change{notice.needsReview === 1 ? "" : "s"} in this range need{notice.needsReview === 1 ? "s" : ""} review and {notice.needsReview === 1 ? "is" : "are"} not on this notice.</strong> The routine changed after {notice.needsReview === 1 ? "it was" : "they were"} recorded. <Link href={`/routine/changes?date=${query.from}`} className="font-semibold underline">Review on Class changes</Link></p>}
      {!notice && <p role="status" className="ruled rounded-lg bg-white p-4 text-sm">Correct the highlighted choices to show the notice.</p>}
    </div>

    {notice && sheets.map(sheet => <section key={sheet.batch ?? "all"} className={styles.sheet} aria-label={`Class change notice${sheet.batch ? `, ${sheet.batch}` : ""}`}>
      <header className={styles.head}>
        <div className="flex items-center gap-2.5">
          {institution.logoUrl ? (
            /* eslint-disable-next-line @next/next/no-img-element -- institution emblem */
            <img src={institution.logoUrl} alt="" className="h-[10mm] w-[10mm] shrink-0 object-contain" />
          ) : null}
          <div><p className={styles.university}>{institution.universityName}</p><p>{institution.departmentName}</p></div>
        </div>
        <div className={styles.meta}><p><strong>Class change notice</strong> · {term.name}</p><p>{range} · {sheet.batch ?? scope}</p><p><PrintedAt generated={generated} /></p></div>
      </header>
      {sheet.rows.length ? <div className={styles.region} role="region" aria-label="Changes" tabIndex={0}>
        <table className={styles.table}>
          <thead><tr><th scope="col">Date</th><th scope="col">Change</th><th scope="col">Class</th>{!sheet.batch && <th scope="col">Batch</th>}<th scope="col">Routine</th><th scope="col">Now</th><th scope="col">Reason</th></tr></thead>
          <tbody>{sheet.rows.map(r => <tr key={`${r.changeId}-${r.date}`}>
            <td className={styles.date}>{shortDate(r.date)}</td>
            <td className={styles.kind}>{CHANGE_KIND_LABELS[r.kind]}</td>
            <td><b>{r.courseCode}</b> · {r.courseTitle}</td>
            {!sheet.batch && <td>{r.batch}</td>}
            <td>{r.routine}</td><td>{r.now}</td><td>{r.reason}</td>
          </tr>)}</tbody>
        </table>
      </div> : <p className={styles.empty}>No class changes in this range.</p>}
      <p className={styles.reference}>Reference: {notice.changeCount} change{notice.changeCount === 1 ? "" : "s"}{notice.latestChangeId != null ? `, latest #${notice.latestChangeId}` : ""}. The weekly routine is unchanged.</p>
      <div className={styles.sign}><span>Routine coordinator</span></div>
    </section>)}
  </div>;
}
