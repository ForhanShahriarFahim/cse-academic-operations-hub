"use client";

/** GOV-01A: the routine request card on Publications — submit, review, decide and publish. */
import { useId, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FileCheck2, Send, ShieldCheck, Undo2, XCircle } from "lucide-react";
import { useTermActions } from "@/components/term-write-context";
import { useConfirm } from "@/components/confirm-dialog";
import type { ActionResult } from "@/lib/action-result";
import type { RequestView } from "@/lib/publication-review-store";
import { changeCount, NOTE_LIMIT, SUMMARY_MIN, type RoutineComparison, type RequestDigest } from "@/lib/publication-review";
import type { PublicContactsSummary } from "@/lib/public-contacts";
import { DAY_NAMES } from "@/lib/time";

const when = (iso: string | null) => iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Dhaka" }) : "";
const button = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md px-4 py-2 text-[13px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45";
const primary = `${button} bg-[var(--color-pine)] text-white hover:bg-[var(--color-pine-2)]`;
const quiet = `${button} border border-[var(--color-line)] bg-white text-ink hover:bg-wash`;
const danger = `${button} border border-[var(--color-clay)]/60 bg-white text-[var(--color-clay)] hover:bg-clay-tint`;
const field = "mt-1 block w-full rounded-md border border-[var(--color-line)] bg-white px-3 py-2 text-[13px] outline-none focus:border-[var(--color-pine)]";

export interface RequestPanelProps {
  canManage: boolean;
  canApprove: boolean;
  actorId: number | null;
  open: (RequestView & { changed: boolean }) | null;
  last: RequestView | null;
  /** null for people who cannot submit, approve or publish; nothing is then said about later changes. */
  draft: {
    fingerprint: string;
    blockers: number;
    digest: RequestDigest;
    comparison: RoutineComparison;
    publicContactsSummary: PublicContactsSummary;
    includedContactsSummary: PublicContactsSummary;
  } | null;
  otherApprovers: number;
  defaultIncludePublicContacts: boolean;
  latestVersionId: number | null;
  nextVersion: number;
}

function State({ tone, children }: { tone: "pine" | "gold" | "clay" | "muted"; children: string }) {
  const color = { pine: "text-[var(--color-pine)]", gold: "text-gold-text", clay: "text-[var(--color-clay)]", muted: "text-muted" }[tone];
  return <span className={`inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide ${color}`}><span aria-hidden="true" className="h-2 w-2 rounded-full border-2 border-current" />{children}</span>;
}

function Trail({ request }: { request: RequestView }) {
  const rows: Array<[string, string]> = [["Submitted", `${request.submittedBy} · ${when(request.submittedAt)}`]];
  if (request.decidedAt) rows.push([request.status === "rejected" ? "Rejected" : "Approved", `${request.decidedBy} · ${when(request.decidedAt)}`]);
  if (request.publishedAt) rows.push(["Published", `${request.publishedBy} · ${when(request.publishedAt)}`]);
  if (request.closedAt) rows.push([request.status === "withdrawn" ? "Withdrawn" : "Closed", `${request.closedBy ?? "Automatically"} · ${when(request.closedAt)}`]);
  return (
    <dl className="grid grid-cols-[6.5rem_1fr] gap-x-3 gap-y-1 text-[12.5px]">
      {rows.map(([label, value]) => <div key={label} className="contents"><dt className="font-semibold text-muted">{label}</dt><dd>{value}</dd></div>)}
    </dl>
  );
}

function Quote({ children, label }: { children: string; label: string }) {
  return <blockquote className="mt-2 border-l-[3px] border-[var(--color-line)] bg-paper px-3 py-2 text-[13px]"><span className="sr-only">{label}: </span>{children}</blockquote>;
}

function Comparison({ comparison, digest }: { comparison: RoutineComparison; digest: RequestDigest }) {
  const [all, setAll] = useState(false);
  const rows = [
    ...comparison.added.map((c) => ({ ...c, kind: "Added" as const, detail: c.label })),
    ...comparison.removed.map((c) => ({ ...c, kind: "Removed" as const, detail: c.label })),
    ...comparison.changed.map((c) => ({ ...c, kind: "Changed" as const, detail: `${c.label} — ${c.changes.map((x) => `${x.field}: ${x.before} → ${x.after}`).join("; ")}` })),
  ].sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.label.localeCompare(b.label));
  const shown = all ? rows : rows.slice(0, 8);
  const kindClass = { Added: "text-[var(--color-pine)]", Removed: "text-[var(--color-clay)]", Changed: "text-gold-text" };
  if (comparison.baseline == null) return <p className="mt-3 text-[12.5px] text-muted">First publication for this term: {digest.classes} classes, {digest.warnings} warning(s).</p>;
  return (
    <div className="mt-3">
      <p className="text-[12.5px]"><strong>Compared with v{comparison.baseline}:</strong> {digest.added} added · {digest.removed} removed · {digest.changed} changed · {digest.warnings} warning(s) · 0 blockers</p>
      {rows.length === 0 ? <p className="mt-1 text-[12.5px] text-muted">No class changes. Other published details (commitments, breaks, contacts or warnings) may differ.</p> : (
        <ul className="mt-2 divide-y divide-[var(--color-line-soft)] border-y border-[var(--color-line-soft)] text-[12.5px]" aria-label={`Changes compared with version ${comparison.baseline}`}>
          {shown.map((row) => (
            <li key={`${row.kind}-${row.id}`} className="grid gap-x-3 py-1.5 sm:grid-cols-[5.5rem_6rem_1fr]">
              <span className={`text-[11px] font-bold uppercase tracking-wide ${kindClass[row.kind]}`}>{row.kind}</span>
              <span className="text-muted">{DAY_NAMES[row.dayOfWeek] ?? ""}</span>
              <span className="min-w-0 break-words">{row.detail}</span>
            </li>
          ))}
        </ul>
      )}
      {rows.length > 8 && <button type="button" onClick={() => setAll(!all)} className="mt-1.5 text-[12.5px] font-semibold text-[var(--color-pine)] underline underline-offset-2">{all ? "Show fewer" : `Show all ${rows.length} changes`}</button>}
    </div>
  );
}

function Result({ result }: { result: ActionResult | null }) {
  if (!result) return null;
  return (
    <div role={result.ok ? "status" : "alert"} className={`mt-3 rounded-md border px-3 py-2.5 text-[12.5px] ${result.ok ? "border-[var(--color-pine)]/30 bg-pine-tint text-[var(--color-pine)]" : "border-[var(--color-clay)]/30 bg-clay-tint text-[var(--color-clay)]"}`}>
      <p className="font-semibold">{result.message}</p>
      {result.issues?.length ? <ul className="mt-1.5 space-y-1">{result.issues.slice(0, 8).map((i, k) => <li key={k}>• <strong>{i.title}</strong> — {i.detail}</li>)}</ul> : null}
    </div>
  );
}

export function RoutineRequestPanel(props: RequestPanelProps) {
  const { submitRoutineRequestAction, decideRoutineRequestAction, publishRoutineRequestAction } = useTermActions();
  const router = useRouter();
  const [ask, confirmDialog] = useConfirm();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  const [summary, setSummary] = useState("");
  const [note, setNote] = useState("");
  const requestKey = `${props.defaultIncludePublicContacts}|${props.open?.id ?? ""}|${props.last?.id ?? ""}`;
  const [contactsOverride, setContactsOverride] = useState<{ key: string; value: boolean } | null>(null);
  const includePublicContacts = contactsOverride?.key === requestKey ? contactsOverride.value : props.defaultIncludePublicContacts;
  const setIncludePublicContacts = (value: boolean) => setContactsOverride({ key: requestKey, value });
  const summaryId = useId(), noteId = useId(), summaryError = useId(), noteError = useId(), contactsId = useId();
  const fieldError = (name: string) => result?.outcome?.kind === "validation" ? result.outcome.fieldErrors[name]?.[0] : undefined;

  const run = (work: () => Promise<ActionResult>) => start(async () => {
    const r = await work();
    setResult(r);
    if (r.ok) { setSummary(""); setNote(""); }
    if (r.ok || r.outcome?.kind === "stale") router.refresh();
  });

  const { open, draft } = props;
  const isSubmitter = !!open && open.submittedById === props.actorId;

  const contactsSummaryBox = (contacts: PublicContactsSummary, enabled: boolean) => {
    const representatives = contacts.representativeCount - contacts.unlistedRepresentativeCount;
    return <div className="mt-3 rounded-md border border-[var(--color-line-soft)] bg-paper px-3 py-2.5 text-[12px] text-ink-2">
      <p className="font-semibold text-ink">
        Public contacts (D-02): {enabled ? "Allowlisted contacts included" : "Redacted (no mobile or email published)"}
      </p>
      <p className="mt-1">
        {contacts.teacherCount} scheduled named teacher{contacts.teacherCount === 1 ? "" : "s"}
        {enabled
          ? ` (${contacts.teachersWithPhone} mobile, ${contacts.teachersWithEmail} email; ${contacts.teachersOmittedPhone} mobile / ${contacts.teachersOmittedEmail} email omitted)`
          : " (all mobiles & emails omitted)"}
        {" · "}
        {representatives} class representative{representatives === 1 ? "" : "s"}
        {" · "}
        {contacts.queryContactCount} query contact{contacts.queryContactCount === 1 ? "" : "s"}
        {contacts.vacancyCodes.length ? ` · Placeholder excluded from named list: ${contacts.vacancyCodes.join(", ")}` : ""}
      </p>
      {(contacts.unlistedBatches.length > 0 || contacts.queryContactCount === 0) && <div role="note" className="mt-2 border-l-[3px] border-[var(--color-gold)] bg-gold-tint px-2.5 py-1.5 text-ink">
        {contacts.unlistedBatches.length > 0 && <p><strong>{contacts.unlistedBatches.length === 1 ? "1 batch has" : `${contacts.unlistedBatches.length} batches have`} no class representative:</strong> {contacts.unlistedBatches.join(", ")}. The routine prints “Not listed” for {contacts.unlistedBatches.length === 1 ? "it" : "them"}.</p>}
        {contacts.queryContactCount === 0 && <p><strong>There is no contact for any query.</strong> The routine prints none.</p>}
      </div>}
      {props.canManage && <Link href="/routine/contacts" className="mt-1.5 inline-block font-semibold text-[var(--color-pine)] underline underline-offset-2">Open routine contacts</Link>}
    </div>;
  };

  const submitForm = (heading: string) => (
    <div>
      <p className="text-[12.5px] text-ink-2">A department approver will compare the draft with the published version before it can be published. You can keep editing; any change after submitting means submitting again.</p>
      <label htmlFor={summaryId} className="mt-3 block text-[12.5px] font-semibold">What changed and why <span className="font-normal text-muted">(required, {SUMMARY_MIN}–{NOTE_LIMIT} characters)</span></label>
      <textarea id={summaryId} value={summary} onChange={(e) => setSummary(e.target.value)} rows={3} maxLength={NOTE_LIMIT}
        aria-invalid={!!fieldError("changeSummary")} aria-describedby={fieldError("changeSummary") ? summaryError : undefined}
        placeholder="For example: Move CSE-2203 26B to NB-304; add a makeup lab for 28B on Sunday." className={field} />
      {fieldError("changeSummary") && <p id={summaryError} className="mt-1 text-[12px] text-[var(--color-clay)]">{fieldError("changeSummary")}</p>}
      {draft && <p className="mt-1.5 text-[12px] text-muted">{draft.digest.baseline == null ? `${draft.digest.classes} classes, first publication for this term` : `${changeCount(draft.comparison)} class change(s) from v${draft.digest.baseline}`}, {draft.digest.warnings} warning(s).</p>}
      {draft && contactsSummaryBox(draft.includedContactsSummary, includePublicContacts)}
      <label htmlFor={contactsId} className="mt-2.5 flex items-start gap-2 rounded-md border border-[var(--color-line-soft)] bg-white px-3 py-2 text-[12.5px]">
        <input id={contactsId} type="checkbox" checked={includePublicContacts} onChange={(e) => setIncludePublicContacts(e.target.checked)}
          className="mt-0.5 h-4 w-4 accent-[var(--color-pine)]" />
        <span>
          <strong className="font-semibold">Include approved public contacts (D-02) in this publication</strong>
          <span className="block text-[11.5px] text-muted">Uncheck to publish a redacted version. Existing published versions are never altered.</span>
        </span>
      </label>
      {draft && draft.blockers > 0 && <p className="mt-2 text-[12.5px] font-semibold text-[var(--color-clay)]">{draft.blockers} blocking issue(s) must be resolved in the Routine Builder before submitting.</p>}
      <div className="mt-3 flex flex-wrap gap-2 border-t border-[var(--color-line-soft)] pt-3">
        <button type="button" className={primary} disabled={pending || !draft || draft.blockers > 0}
          onClick={() => run(() => submitRoutineRequestAction(summary.trim(), { includePublicContacts }))}>
          <Send size={14} aria-hidden="true" />{pending ? "Submitting…" : heading}
        </button>
      </div>
    </div>
  );

  let tone: "pine" | "gold" | "clay" | "muted" = "muted", title = "No open request", state = "No open request", body: React.ReactNode;

  if (!open) {
    title = props.canManage ? "Submit for approval" : "No routine draft is awaiting approval";
    body = <>
      {props.last && ["rejected", "closed", "withdrawn"].includes(props.last.status) && (
        <div className={`mb-4 rounded-md border px-3 py-2.5 ${props.last.status === "rejected" ? "border-[var(--color-clay)]/35 bg-clay-tint" : "border-[var(--color-line)] bg-wash"}`}>
          <p className="text-[12.5px] font-semibold">{props.last.status === "rejected" ? "The last request was rejected" : props.last.status === "withdrawn" ? "The last request was withdrawn" : "The last request was closed"}</p>
          <div className="mt-1.5"><Trail request={props.last} /></div>
          {(props.last.decisionNote ?? props.last.closeNote) && <Quote label="Note">{(props.last.decisionNote ?? props.last.closeNote)!}</Quote>}
        </div>
      )}
      {props.canManage ? submitForm(props.last?.status === "rejected" ? "Submit again" : "Submit for approval")
        : <p className="text-[12.5px] text-ink-2">A routine coordinator submits the working draft. You will be able to review it here.</p>}
    </>;
  } else if (open.changed) {
    tone = "clay"; state = "Cannot be approved"; title = "Changed since submission";
    body = <>
      <Trail request={open} />
      <p className="mt-2 text-[12.5px]">The routine was edited after {open.submittedBy} submitted it, so this is no longer what was submitted. It cannot be approved or published.</p>
      <p className="mt-1 text-[12px] text-muted">Any change that would appear in the publication counts: classes, rooms, teachers, verified commitments, breaks, the time grid and publication contacts.</p>
      {props.canManage && <div className="mt-3">{submitForm("Submit the current draft")}</div>}
      {isSubmitter && !props.canManage && <div className="mt-3"><button type="button" className={quiet} disabled={pending} onClick={() => run(() => decideRoutineRequestAction(open.id, { command: "withdraw" }))}><Undo2 size={14} aria-hidden="true" />Withdraw request</button></div>}
    </>;
  } else if (open.status === "submitted") {
    tone = "gold"; state = "Awaiting approval";
    const canDecide = props.canApprove && !isSubmitter;
    title = canDecide ? "Draft awaiting your approval" : isSubmitter ? "Waiting for another approver" : "Awaiting approval";
    body = <>
      <Trail request={open} />
      <Quote label="Change summary">{open.changeSummary}</Quote>
      {draft && <Comparison comparison={draft.comparison} digest={draft.digest} />}
      {draft && contactsSummaryBox(draft.publicContactsSummary, open.includePublicContacts)}
      <p className="mt-2 text-[12px] text-muted">The <Link className="font-semibold text-[var(--color-pine)] underline" href="/routine">routine</Link>, <Link className="font-semibold text-[var(--color-pine)] underline" href="/teachers">teacher</Link> and <Link className="font-semibold text-[var(--color-pine)] underline" href="/rooms">room</Link> views show exactly what was submitted while it is unchanged.</p>
      {canDecide && <>
        <label htmlFor={noteId} className="mt-3 block text-[12.5px] font-semibold">Note <span className="font-normal text-muted">(required to reject, optional to approve, up to {NOTE_LIMIT} characters)</span></label>
        <textarea id={noteId} value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={NOTE_LIMIT} className={field}
          aria-invalid={!!fieldError("note")} aria-describedby={fieldError("note") ? noteError : undefined} />
        {fieldError("note") && <p id={noteError} className="mt-1 text-[12px] text-[var(--color-clay)]">{fieldError("note")}</p>}
        <div className="mt-3 flex flex-wrap gap-2 border-t border-[var(--color-line-soft)] pt-3">
          <button type="button" className={primary} disabled={pending} onClick={async () => {
            if (!await ask({ title: "Approve this routine draft?", body: "It can then be published by a coordinator or approver. Nothing is public until it is published.", confirmLabel: "Approve", tone: "primary" })) return;
            run(() => decideRoutineRequestAction(open.id, { command: "approve", note, fingerprint: open.fingerprint }));
          }}><ShieldCheck size={14} aria-hidden="true" />Approve</button>
          <button type="button" className={danger} disabled={pending} onClick={() => run(() => decideRoutineRequestAction(open.id, { command: "reject", note, fingerprint: open.fingerprint }))}>
            <XCircle size={14} aria-hidden="true" />Reject with note
          </button>
        </div>
      </>}
      {isSubmitter && <>
        <p className="mt-3 text-[12.5px]">You submitted this request, so someone else must approve it.{props.otherApprovers > 0 ? ` People who can approve: ${props.otherApprovers}.` : ""}</p>
        {props.otherApprovers === 0 && <p role="note" className="mt-2 rounded-md border border-[var(--color-clay)]/35 bg-clay-tint px-3 py-2 text-[12.5px] text-[var(--color-clay)]">No one other than you can approve routine publication. Ask an administrator to assign the department approver role. Nothing can be approved until then.</p>}
        <div className="mt-3"><button type="button" className={quiet} disabled={pending} onClick={() => run(() => decideRoutineRequestAction(open.id, { command: "withdraw" }))}><Undo2 size={14} aria-hidden="true" />Withdraw request</button></div>
      </>}
    </>;
  } else {
    tone = "pine"; state = "Approved"; title = draft ? `Approved — ready to publish as v${props.nextVersion}` : "Approved for publication";
    const canPublish = props.canManage || props.canApprove;
    body = <>
      <Trail request={open} />
      <Quote label="Change summary">{open.changeSummary}</Quote>
      {open.decisionNote && <Quote label="Approval note">{open.decisionNote}</Quote>}
      {draft && contactsSummaryBox(draft.publicContactsSummary, open.includePublicContacts)}
      {draft && <p className="mt-2 text-[12.5px]">The draft is unchanged since submission.</p>}
      <div className="mt-3 flex flex-wrap gap-2 border-t border-[var(--color-line-soft)] pt-3">
        {canPublish && <button type="button" className={primary} disabled={pending} onClick={async () => {
          if (!await ask({ title: `Publish v${props.nextVersion}?`, body: "Students and teachers will see this version on the public routine. The current version is kept in the archive, not deleted, and a published version cannot be edited.", confirmLabel: `Publish v${props.nextVersion}`, tone: "primary" })) return;
          run(() => publishRoutineRequestAction(open.id, { fingerprint: open.fingerprint, expectedLatestVersionId: props.latestVersionId }));
        }}><FileCheck2 size={14} aria-hidden="true" />{pending ? "Checking & publishing…" : `Publish v${props.nextVersion}`}</button>}
        {isSubmitter && <button type="button" className={quiet} disabled={pending} onClick={() => run(() => decideRoutineRequestAction(open.id, { command: "withdraw" }))}><Undo2 size={14} aria-hidden="true" />Withdraw</button>}
      </div>
    </>;
  }

  const head = { pine: "bg-wash", gold: "bg-gold-tint", clay: "bg-clay-tint", muted: "bg-wash" }[tone];
  return (
    <section aria-labelledby={`${summaryId}-title`} className="overflow-hidden rounded-lg border border-[var(--color-line)] bg-white">
      {confirmDialog}
      <div className={`flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-[var(--color-line)] px-4 py-3 ${head}`}>
        <h2 id={`${summaryId}-title`} className="font-serif text-[16px] font-semibold">{title}</h2>
        <State tone={tone}>{state}</State>
      </div>
      <div className="px-4 py-3.5">
        {body}
        <Result result={result} />
      </div>
    </section>
  );
}
