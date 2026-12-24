"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Award, Search, UserCheck, X } from "lucide-react";
import { Badge } from "@/components/ui";
import { CertificateCanvas } from "./certificate-canvas";
import {
  issueCertificateAction,
  searchCertificateStudentsAction,
  type CertificateStudentChoice,
} from "@/lib/certificate-actions";
import {
  issueFieldDefault,
  issueFormFields,
  pickStudentFields,
  pageGeometry,
  type CertCategory,
} from "@/lib/certificates";
import type { TemplateVersionView } from "@/lib/certificate-store";

export interface IssueTemplateOption {
  id: number;
  departmentId: number;
  departmentCode: string;
  name: string;
  category: CertCategory;
  serialPrefix: string;
  version: TemplateVersionView;
}

export interface ReissuePrefill {
  certificateId: number;
  serialNumber: string;
  templateId: number;
  templateVersionId: number;
  recipientName: string;
  recipientCode: string | null;
  studentId: number | null;
  termId: number | null;
  issueDate: string;
  fieldValues: Record<string, string>;
}

export function IssueCertificateForm({
  templates,
  terms,
  batches,
  courses,
  defaultTermId,
  defaultToday,
  initialTemplateId,
  canPickStudents,
  reissue,
  defaultInstitution,
}: {
  templates: IssueTemplateOption[];
  terms: Array<{ id: number; name: string; status: string }>;
  batches: string[];
  courses: string[];
  defaultTermId: number | null;
  defaultToday: string;
  initialTemplateId: number | null;
  canPickStudents: boolean;
  reissue: ReissuePrefill | null;
  defaultInstitution?: { universityName: string; departmentName: string };
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [searching, startSearch] = useTransition();

  // A reissue whose template is no longer active starts without one: the person chooses, nothing is switched silently.
  const reissueTemplateMissing = reissue != null && !templates.some((t) => t.id === reissue.templateId);
  const startTemplate = reissueTemplateMissing ? undefined : templates.find((t) => t.id === (reissue?.templateId ?? initialTemplateId)) ?? templates[0];
  const [templateId, setTemplateId] = useState<number>(startTemplate?.id ?? 0);
  const selected = templates.find((t) => t.id === templateId);

  const [recipientName, setRecipientName] = useState(reissue?.recipientName ?? "");
  const [recipientCode, setRecipientCode] = useState(reissue?.recipientCode ?? "");
  const [linkedStudentId, setLinkedStudentId] = useState<number | null>(canPickStudents ? (reissue?.studentId ?? null) : null);
  const [termId, setTermId] = useState<string>(String((reissue ? reissue.termId : defaultTermId) ?? ""));
  const [issueDate, setIssueDate] = useState(reissue?.issueDate ?? defaultToday);

  const [values, setValues] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = selected ? {} : { ...reissue?.fieldValues };
    if (selected) {
      for (const f of issueFormFields(selected.version.layout)) init[f.key] = reissue?.fieldValues[f.key] ?? (reissue?.templateVersionId === selected.version.id ? "" : issueFieldDefault(f, defaultInstitution));
      // A reissue on the same version repeats the voided certificate: what was empty there stays empty.
      const sameVersion = reissue?.templateVersionId === selected.version.id, startTermId = reissue ? reissue.termId : defaultTermId;
      if (!sameVersion && !init.term && startTermId) {
        const t = terms.find((x) => x.id === startTermId);
        if (t) init.term = t.name;
      }
    }
    return init;
  });

  // A reissue for a linked student starts from that student's batch and course, so picking someone else replaces them.
  const [picked, setPicked] = useState<Record<string, string>>((): Record<string, string> => reissue?.studentId
    ? { batch: reissue.fieldValues.batch ?? "", course: reissue.fieldValues.course ?? "" } : {});
  const [pickedStudentId, setPickedStudentId] = useState<number | null>(reissue?.studentId ?? null);
  const [studentQuery, setStudentQuery] = useState("");
  const [studentMatches, setStudentMatches] = useState<CertificateStudentChoice[]>([]);
  const [studentMessage, setStudentMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});

  const formFields = useMemo(() => (selected ? issueFormFields(selected.version.layout) : []), [selected]);
  const studentCodeRequired = useMemo(
    () => Boolean(selected?.version.layout.fields.some((f) => f.kind === "standard" && f.key === "student_code" && f.required)),
    [selected],
  );

  function onTemplateChange(nextId: number) {
    setTemplateId(nextId);
    const tpl = templates.find((t) => t.id === nextId);
    if (!tpl) return;
    setValues((prev) => {
      const next: Record<string, string> = { ...prev };
      for (const f of issueFormFields(tpl.version.layout)) {
        if (next[f.key] === undefined) next[f.key] = issueFieldDefault(f, defaultInstitution);
      }
      return next;
    });
  }

  function onTermChange(nextTermId: string) {
    setTermId(nextTermId);
    const t = terms.find((x) => String(x.id) === nextTermId);
    if (t) setValues((prev) => ({ ...prev, term: t.name }));
  }

  function onSearchStudents(e: React.FormEvent) {
    e.preventDefault();
    setStudentMessage(null);
    startSearch(async () => {
      const res = await searchCertificateStudentsAction({ query: studentQuery });
      if (!res.ok) {
        setStudentMessage(res.message);
        setStudentMatches([]);
        return;
      }
      setStudentMatches(res.students ?? []);
      setStudentMessage((res.students?.length ?? 0) === 0 ? "No matching active students found." : null);
    });
  }

  function applyStudent(stu: CertificateStudentChoice) {
    setLinkedStudentId(stu.id);
    setRecipientName(stu.fullName);
    setRecipientCode(stu.studentCode);
    const next = pickStudentFields(values, picked, stu, pickedStudentId === stu.id);
    setPickedStudentId(stu.id);
    setValues(next.values);
    setPicked(next.picked);
    setStudentMatches([]);
    setStudentMessage(`Prefilled from student directory: ${stu.fullName} (${stu.studentCode}).`);
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    setError(null);
    setFieldErrors({});
    startTransition(async () => {
      const res = await issueCertificateAction({
        templateId: selected.id,
        expectedVersionId: selected.version.id,
        recipientName,
        recipientCode: recipientCode || null,
        studentId: linkedStudentId,
        termId: termId ? Number(termId) : null,
        issueDate,
        values,
        replacesCertificateId: reissue?.certificateId ?? null,
      });
      if (!res.ok) {
        setError(res.message);
        if (res.outcome?.kind === "validation") setFieldErrors(res.outcome.fieldErrors);
        return;
      }
      const id = res.outcome?.kind === "success" ? res.outcome.entityId : null;
      router.push(id ? `/certificates/issued/${id}?issued=1` : "/certificates/register");
      router.refresh();
    });
  }

  if (!selected) {
    return reissue ? (
      <div className="max-w-xl space-y-4 rounded-lg border border-[var(--color-line)] bg-white p-4">
        <div role="status" className="rounded-md border-l-4 border-[var(--color-gold)] bg-gold-tint px-3.5 py-2.5 text-[13px] text-gold-text">
          <strong>The template of {reissue.serialNumber} is no longer active.</strong> Choose the template for the replacement. The recipient&apos;s details are kept.
        </div>
        <label className="block text-[13px] font-semibold text-ink-2">
          Active template
          <select value="" onChange={(e) => { if (e.target.value) onTemplateChange(Number(e.target.value)); }}
            className="mt-1 block min-h-11 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-[13.5px] font-normal">
            <option value="">Choose a template…</option>
            {templates.map((t) => <option key={t.id} value={t.id}>{t.name} (v{t.version.versionNumber} · {t.serialPrefix})</option>)}
          </select>
        </label>
      </div>
    ) : null;
  }

  const geom = pageGeometry(selected.version.pageSize, selected.version.orientation);
  const year = /^\d{4}/.test(issueDate) ? issueDate.slice(0, 4) : String(new Date().getFullYear());
  const serialPreview = `${selected.serialPrefix}-${year}-####`;
  const previewValues: Record<string, string> = {
    ...values,
    recipient_name: recipientName,
    student_code: recipientCode,
    issue_date: issueDate,
    serial_number: serialPreview,
  };
  const errText = (key: string) => fieldErrors[key]?.[0] ?? null;

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(19rem,1fr)_minmax(0,1.35fr)] lg:items-start">
      <form onSubmit={onSubmit} className="space-y-4 rounded-lg border border-[var(--color-line)] bg-white p-4">
        {reissue ? (
          <div className="rounded-md border-l-4 border-[var(--color-gold)] bg-gold-tint px-3.5 py-2.5 text-[13px] text-gold-text">
            <strong>Reissuing replacement for voided {reissue.serialNumber}.</strong> A new sequential serial number will be assigned and linked to the voided record.
          </div>
        ) : null}

        {error ? (
          <div role="alert" className="rounded-md border-l-4 border-[var(--color-clay)] bg-clay-tint px-3.5 py-2.5 text-[13.5px] font-medium text-[var(--color-clay)]">
            {error}
          </div>
        ) : null}

        <label className="block text-[13px] font-semibold text-ink-2">
          Active template
          <select
            value={selected.id}
            onChange={(e) => onTemplateChange(Number(e.target.value))}
            className="mt-1 block min-h-11 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-[13.5px] font-normal"
          >
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} (v{t.version.versionNumber} · {t.serialPrefix})
              </option>
            ))}
          </select>
        </label>

        {canPickStudents ? (
          <section aria-label="Pick from student directory" className="rounded-md border border-[var(--color-line)] bg-wash p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[12.5px] font-semibold text-ink-2">Pick from student directory (optional)</span>
              <Badge tone="pine">Directory access</Badge>
            </div>
            <p className="text-[12px] text-muted">Prefills name, Student ID, batch and course. Private phone numbers are never loaded or printed. Leave blank for external recipients.</p>
            <div className="flex gap-1.5">
              <input
                type="search"
                value={studentQuery}
                onChange={(e) => setStudentQuery(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") onSearchStudents(e); }}
                placeholder="Search student name or ID…"
                aria-label="Search student directory"
                className="min-h-10 min-w-0 flex-1 rounded-md border border-[var(--color-line)] bg-white px-2.5 text-[13px]"
              />
              <button
                type="button"
                disabled={searching}
                onClick={onSearchStudents}
                className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-md border border-[var(--color-pine)] bg-white px-3 text-[13px] font-semibold text-[var(--color-pine)] hover:bg-sheet disabled:opacity-60"
              >
                <Search size={14} aria-hidden="true" />
                {searching ? "…" : "Find"}
              </button>
            </div>
            {linkedStudentId ? (
              <div className="flex items-center justify-between gap-2 rounded bg-pine-tint px-2.5 py-1.5 text-[12.5px] text-[var(--color-pine)]">
                <span className="inline-flex items-center gap-1 font-semibold"><UserCheck size={14} aria-hidden="true" />Linked to portal student record</span>
                <button type="button" onClick={() => setLinkedStudentId(null)} className="inline-flex items-center gap-0.5 text-[12px] underline">
                  <X size={12} aria-hidden="true" />Unlink
                </button>
              </div>
            ) : null}
            {studentMessage ? <p className="text-[12px] text-ink-2" role="status" aria-live="polite">{studentMessage}</p> : null}
            {studentMatches.length > 0 ? (
              <ul className="max-h-44 divide-y divide-[var(--color-line-soft)] overflow-y-auto rounded border border-[var(--color-line)] bg-white">
                {studentMatches.map((stu) => (
                  <li key={stu.id}>
                    <button
                      type="button"
                      onClick={() => applyStudent(stu)}
                      className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[12.5px] hover:bg-wash"
                    >
                      <span className="min-w-0">
                        <strong className="block truncate">{stu.fullName}</strong>
                        <span className="font-mono text-[12px] text-muted">{stu.studentCode}{stu.batchLabel ? ` · ${stu.batchLabel}` : ""}</span>
                      </span>
                      <span className="shrink-0 font-semibold text-[var(--color-pine)]">Use</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        ) : (
          <p className="rounded-md border border-[var(--color-line)] bg-sheet px-3 py-2 text-[12.5px] text-muted">
            Enter the recipient&apos;s details below (supports English and বাংলা).
          </p>
        )}

        <label className="block text-[13px] font-semibold text-ink-2">
          Recipient name *
          <input
            type="text"
            required
            maxLength={160}
            value={recipientName}
            onChange={(e) => setRecipientName(e.target.value)}
            placeholder="English or বাংলা name"
            aria-invalid={Boolean(errText("recipientName"))}
            className="mt-1 block min-h-11 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-[13.5px] font-normal"
          />
          {errText("recipientName") ? <span className="mt-1 block text-[12px] font-normal text-[var(--color-clay)]">{errText("recipientName")}</span> : null}
        </label>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-[13px] font-semibold text-ink-2">
            Student ID {studentCodeRequired ? "*" : "(optional)"}
            <input
              type="text"
              required={studentCodeRequired}
              maxLength={64}
              value={recipientCode}
              onChange={(e) => setRecipientCode(e.target.value)}
              placeholder="Leading zeroes preserved"
              aria-invalid={Boolean(errText("recipientCode"))}
              className="mt-1 block min-h-11 w-full rounded-md border border-[var(--color-line)] bg-white px-3 font-mono text-[13.5px]"
            />
            {errText("recipientCode") ? <span className="mt-1 block text-[12px] font-normal text-[var(--color-clay)]">{errText("recipientCode")}</span> : null}
          </label>

          <label className="block text-[13px] font-semibold text-ink-2">
            Issue date (Dhaka) *
            <input
              type="date"
              required
              value={issueDate}
              onChange={(e) => setIssueDate(e.target.value)}
              aria-invalid={Boolean(errText("issueDate"))}
              className="mt-1 block min-h-11 w-full rounded-md border border-[var(--color-line)] bg-white px-3 font-mono text-[13.5px]"
            />
            {errText("issueDate") ? <span className="mt-1 block text-[12px] font-normal text-[var(--color-clay)]">{errText("issueDate")}</span> : null}
          </label>
        </div>

        <label className="block text-[13px] font-semibold text-ink-2">
          Academic term (optional)
          <select
            value={termId}
            onChange={(e) => onTermChange(e.target.value)}
            className="mt-1 block min-h-11 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-[13.5px] font-normal"
          >
            <option value="">None</option>
            {terms.map((t) => <option key={t.id} value={t.id}>{t.name}{t.status === "active" ? " (active)" : ""}</option>)}
          </select>
        </label>

        {formFields.map((spec) => (
          <label key={spec.key} className="block text-[13px] font-semibold text-ink-2">
            {spec.label} {spec.required ? "*" : "(optional)"}
            <input
              type="text"
              required={spec.required}
              maxLength={300}
              list={spec.key === "batch" ? "cert-batch-list" : spec.key === "course" ? "cert-course-list" : undefined}
              value={values[spec.key] ?? ""}
              onChange={(e) => setValues((prev) => ({ ...prev, [spec.key]: e.target.value }))}
              aria-invalid={Boolean(errText(`field_${spec.key}`))}
              className="mt-1 block min-h-11 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-[13.5px] font-normal"
            />
            {errText(`field_${spec.key}`) ? <span className="mt-1 block text-[12px] font-normal text-[var(--color-clay)]">{errText(`field_${spec.key}`)}</span> : null}
          </label>
        ))}

        <datalist id="cert-batch-list">
          {batches.map((b) => <option key={b} value={b} />)}
        </datalist>
        <datalist id="cert-course-list">
          {courses.map((c) => <option key={c} value={c} />)}
        </datalist>

        <div className="flex flex-wrap items-center gap-2 pt-2">
          <button
            type="submit"
            disabled={pending}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-md bg-[var(--color-pine)] px-4 text-[13.5px] font-semibold text-white hover:bg-[var(--color-pine-2)] disabled:opacity-60"
          >
            <Award size={15} aria-hidden="true" />
            {pending ? "Issuing…" : "Issue certificate"}
          </button>
          <Link href="/certificates" className="inline-flex min-h-11 items-center rounded-md border border-[var(--color-line)] bg-white px-4 text-[13.5px] font-semibold text-[var(--color-ink)] hover:bg-wash">
            Cancel
          </Link>
        </div>
      </form>

      {/* Live proportional preview */}
      <section aria-labelledby="live-preview-heading" className="min-w-0 space-y-3 rounded-lg border border-[var(--color-line)] bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="live-preview-heading" className="font-display text-[17px] font-semibold">Live preview</h2>
          <span className="font-mono text-[12.5px] text-muted">{geom.label} · v{selected.version.versionNumber}</span>
        </div>
        <div className="inline-block rounded border border-[var(--color-gold)] bg-gold-tint px-2.5 py-0.5 text-[11.5px] font-bold uppercase tracking-[0.06em] text-gold-text">
          Preview — Not issued
        </div>
        <CertificateCanvas
          pageSize={selected.version.pageSize}
          orientation={selected.version.orientation}
          backgroundFileId={selected.version.backgroundFileId}
          layout={selected.version.layout}
          values={previewValues}
          serialPreview={serialPreview}
        />
        <p className="text-[12.5px] text-muted">
          The preview does not consume a serial number. Issuing locks version <span className="font-mono font-semibold">v{selected.version.versionNumber}</span> and assigns the next sequential serial under <span className="font-mono">{selected.serialPrefix}</span>.
        </p>
      </section>
    </div>
  );
}
