"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { History, ImagePlus, Trash2 } from "lucide-react";
import { Badge, Panel } from "@/components/ui";
import { useConfirm } from "@/components/confirm-dialog";
import { buttonClass, inputClass } from "@/components/account/styles";
import {
  removeInstitutionLogoAction,
  updateInstitutionProfileAction,
  uploadInstitutionLogoAction,
} from "@/lib/institution-actions";
import { loadSettingsHistoryAction } from "@/lib/decision-register-actions";
import {
  INSTITUTION_LOGO_ACCEPT,
  acronymDisplay,
  universityWithLocation,
  type InstitutionProfileRecord,
  institutionLogoSizeRefusal,
} from "@/lib/institution-profile";
import { formatCertBytes } from "@/lib/certificates";
import type { SettingsAuditEntry } from "@/lib/institution-store";

const formatStamp = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dhaka",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));

export function InstitutionProfilePanel({
  profile,
  canEdit,
  initialHistory,
}: {
  profile: InstitutionProfileRecord;
  canEdit: boolean;
  initialHistory: SettingsAuditEntry[];
}) {
  const router = useRouter();
  const [ask, confirmDialog] = useConfirm();
  const [pending, startTransition] = useTransition();
  const [logoPending, startLogoTransition] = useTransition();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [history, setHistory] = useState<SettingsAuditEntry[]>(initialHistory);
  const [historyLoading, setHistoryLoading] = useState(false);

  const [universityName, setUniversityName] = useState(profile.universityName);
  const [departmentName, setDepartmentName] = useState(profile.departmentName);
  const [departmentShortName, setDepartmentShortName] = useState(profile.departmentShortName);
  const [programmeName, setProgrammeName] = useState(profile.programmeName);
  const [campusLocation, setCampusLocation] = useState(profile.campusLocation ?? "");
  const [acronym, setAcronym] = useState(profile.acronym ?? "");
  const [acronymConfirmed, setAcronymConfirmed] = useState(profile.acronymConfirmed);
  const [portalTitle, setPortalTitle] = useState(profile.portalTitle);
  const [changeReason, setChangeReason] = useState("");

  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [logoFeedback, setLogoFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [logoReason, setLogoReason] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const previewHeader = {
    universityName: universityName.trim() || profile.universityName,
    departmentName: departmentName.trim() || profile.departmentName,
    campusLocation: campusLocation.trim() || null,
    programmeName: programmeName.trim() || profile.programmeName,
    acronym: acronym.trim() || null,
    acronymConfirmed: Boolean(acronym.trim()) && acronymConfirmed,
    logoUrl: profile.logoUrl,
  };

  function resetForm() {
    setUniversityName(profile.universityName);
    setDepartmentName(profile.departmentName);
    setDepartmentShortName(profile.departmentShortName);
    setProgrammeName(profile.programmeName);
    setCampusLocation(profile.campusLocation ?? "");
    setAcronym(profile.acronym ?? "");
    setAcronymConfirmed(profile.acronymConfirmed);
    setPortalTitle(profile.portalTitle);
    setChangeReason("");
    setFieldErrors({});
    setFeedback(null);
  }

  async function refreshHistory() {
    setHistoryLoading(true);
    try {
      const res = await loadSettingsHistoryAction({ entity: "institution_profile" });
      if (res.ok && res.entries) setHistory(res.entries);
    } finally {
      setHistoryLoading(false);
    }
  }

  function onSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setFieldErrors({});
    startTransition(async () => {
      const res = await updateInstitutionProfileAction({
        universityName,
        departmentName,
        departmentShortName,
        programmeName,
        campusLocation,
        acronym,
        acronymConfirmed,
        portalTitle,
        changeReason,
        expectedRevision: profile.revision,
      });
      setFeedback({ ok: res.ok, message: res.message });
      if (!res.ok) {
        const errs = res.outcome?.kind === "validation" ? (res.outcome.fieldErrors ?? {}) : {};
        setFieldErrors(errs);
        const firstField = Object.keys(errs)[0];
        if (firstField && formRef.current) {
          formRef.current.querySelector<HTMLElement>(`[name="${firstField}"]`)?.focus();
        }
        return;
      }
      setChangeReason("");
      router.refresh();
      if (historyOpen) void refreshHistory();
    });
  }

  function onUploadLogo(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const logo = fd.get("logo");
    const tooLarge = logo instanceof File ? institutionLogoSizeRefusal(logo) : null;
    if (tooLarge) { setLogoFeedback({ ok: false, message: tooLarge }); return; }
    fd.set("expectedRevision", String(profile.revision));
    fd.set("reason", logoReason);
    setLogoFeedback(null);
    startLogoTransition(async () => {
      const res = await uploadInstitutionLogoAction(fd);
      setLogoFeedback({ ok: res.ok, message: res.message });
      if (res.ok) {
        setLogoReason("");
        if (fileInputRef.current) fileInputRef.current.value = "";
        router.refresh();
        if (historyOpen) void refreshHistory();
      }
    });
  }

  async function onRemoveLogo() {
    const confirmed = await ask({
      title: "Remove active institution logo?",
      body: "New drafts, portal chrome and future publications will print without a logo until a new one is uploaded. Previously published routines keep their archived emblem.",
      confirmLabel: "Remove logo",
      tone: "danger",
    });
    if (!confirmed) return;
    setLogoFeedback(null);
    startLogoTransition(async () => {
      const res = await removeInstitutionLogoAction({ expectedRevision: profile.revision, reason: logoReason });
      setLogoFeedback({ ok: res.ok, message: res.message });
      if (res.ok) {
        setLogoReason("");
        router.refresh();
        if (historyOpen) void refreshHistory();
      }
    });
  }

  const err = (field: string) =>
    fieldErrors[field]?.[0] ? (
      <p id={`inst-err-${field}`} role="alert" className="mt-1 text-[12px] font-semibold text-[var(--color-clay)]">
        {fieldErrors[field][0]}
      </p>
    ) : null;

  const invalidProps = (field: string) =>
    fieldErrors[field]?.length ? ({ "aria-invalid": true, "aria-describedby": `inst-err-${field}` } as const) : {};

  return (
    <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
      {confirmDialog}

      <Panel
        title="Institution profile & printed header"
        sub={canEdit
          ? `Editable by System Administrators · Revision ${profile.revision}. Published routine snapshots and issued certificates keep their frozen headers.`
          : `Read-only view · Revision ${profile.revision}. Only System Administrators can edit institution branding.`}
      >
        {feedback ? (
          <div
            role={feedback.ok ? "status" : "alert"}
            aria-live="polite"
            className={`mb-4 rounded-md border-l-4 px-3.5 py-2.5 text-[13px] font-medium ${
              feedback.ok
                ? "border-[var(--color-pine)] bg-pine-tint text-[var(--color-pine)]"
                : "border-[var(--color-clay)] bg-clay-tint text-[var(--color-clay)]"
            }`}
          >
            {feedback.message}
          </div>
        ) : null}

        {canEdit ? (
          <form ref={formRef} onSubmit={onSaveProfile} className="grid min-w-0 gap-3.5 sm:grid-cols-2" noValidate>
            <div className="sm:col-span-2">
              <label htmlFor="inst-universityName" className="mb-1 block text-[12.5px] font-semibold text-ink-2">
                University name
              </label>
              <input
                id="inst-universityName"
                name="universityName"
                type="text"
                maxLength={160}
                value={universityName}
                onChange={(e) => setUniversityName(e.target.value)}
                className={inputClass}
                {...invalidProps("universityName")}
              />
              {err("universityName")}
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="inst-departmentName" className="mb-1 block text-[12.5px] font-semibold text-ink-2">
                Department name (full)
              </label>
              <input
                id="inst-departmentName"
                name="departmentName"
                type="text"
                maxLength={160}
                value={departmentName}
                onChange={(e) => setDepartmentName(e.target.value)}
                className={inputClass}
                {...invalidProps("departmentName")}
              />
              {err("departmentName")}
            </div>

            <div>
              <label htmlFor="inst-departmentShortName" className="mb-1 block text-[12.5px] font-semibold text-ink-2">
                Short department name
              </label>
              <input
                id="inst-departmentShortName"
                name="departmentShortName"
                type="text"
                maxLength={80}
                value={departmentShortName}
                onChange={(e) => setDepartmentShortName(e.target.value)}
                className={inputClass}
                {...invalidProps("departmentShortName")}
              />
              <p className="mt-1 text-[11.5px] text-muted">Used in sidebar subtitle and signature blocks.</p>
              {err("departmentShortName")}
            </div>

            <div>
              <label htmlFor="inst-programmeName" className="mb-1 block text-[12.5px] font-semibold text-ink-2">
                Programme name
              </label>
              <input
                id="inst-programmeName"
                name="programmeName"
                type="text"
                maxLength={120}
                value={programmeName}
                onChange={(e) => setProgrammeName(e.target.value)}
                className={inputClass}
                {...invalidProps("programmeName")}
              />
              {err("programmeName")}
            </div>

            <div>
              <label htmlFor="inst-campusLocation" className="mb-1 block text-[12.5px] font-semibold text-ink-2">
                Campus / city location (optional)
              </label>
              <input
                id="inst-campusLocation"
                name="campusLocation"
                type="text"
                maxLength={80}
                value={campusLocation}
                onChange={(e) => setCampusLocation(e.target.value)}
                className={inputClass}
                {...invalidProps("campusLocation")}
              />
              <p className="mt-1 text-[11.5px] text-muted">Printed after university name on Individual Class Routine.</p>
              {err("campusLocation")}
            </div>

            <div>
              <label htmlFor="inst-portalTitle" className="mb-1 block text-[12.5px] font-semibold text-ink-2">
                Portal title
              </label>
              <input
                id="inst-portalTitle"
                name="portalTitle"
                type="text"
                maxLength={100}
                value={portalTitle}
                onChange={(e) => setPortalTitle(e.target.value)}
                className={inputClass}
                {...invalidProps("portalTitle")}
              />
              {err("portalTitle")}
            </div>

            <div>
              <label htmlFor="inst-acronym" className="mb-1 block text-[12.5px] font-semibold text-ink-2">
                Acronym (optional)
              </label>
              <input
                id="inst-acronym"
                name="acronym"
                type="text"
                maxLength={24}
                value={acronym}
                onChange={(e) => setAcronym(e.target.value)}
                className={inputClass}
                {...invalidProps("acronym")}
              />
              <p className="mt-1 text-[11.5px] text-muted">Displayed as: <strong>{acronymDisplay(previewHeader)}</strong></p>
              {err("acronym")}
            </div>

            <div>
              <label htmlFor="inst-timeZone" className="mb-1 block text-[12.5px] font-semibold text-ink-2">
                Time zone (fixed)
              </label>
              <input
                id="inst-timeZone"
                type="text"
                value={profile.timeZone}
                readOnly
                className={`${inputClass} bg-wash text-muted`}
              />
              <p className="mt-1 text-[11.5px] text-muted">All schedules, attendance and payment dates use Asia/Dhaka.</p>
            </div>

            <div className="sm:col-span-2">
              <label className="flex items-start gap-2.5 rounded-md border border-[var(--color-line-soft)] bg-wash px-3 py-2.5 text-[12.5px]">
                <input
                  type="checkbox"
                  name="acronymConfirmed"
                  checked={Boolean(acronym.trim()) && acronymConfirmed}
                  disabled={!acronym.trim()}
                  onChange={(e) => setAcronymConfirmed(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-pine)]"
                />
                <span>
                  <strong>Official acronym confirmed</strong> — when unchecked, Settings labels the acronym provisional and official printed sheets omit it.
                </span>
              </label>
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="inst-changeReason" className="mb-1 block text-[12.5px] font-semibold text-ink-2">
                Change note (optional, recorded in audit history)
              </label>
              <input
                id="inst-changeReason"
                name="changeReason"
                type="text"
                maxLength={500}
                placeholder="e.g., Confirmed official campus line with Registrar office"
                value={changeReason}
                onChange={(e) => setChangeReason(e.target.value)}
                className={inputClass}
                {...invalidProps("changeReason")}
              />
              {err("changeReason")}
            </div>

            <div className="flex flex-wrap gap-2 pt-1 sm:col-span-2">
              <button type="submit" disabled={pending} className={buttonClass.primary}>
                {pending ? "Saving…" : "Save institution profile"}
              </button>
              <button type="button" disabled={pending} onClick={resetForm} className={buttonClass.secondary}>
                Reset edits
              </button>
            </div>
          </form>
        ) : (
          <dl className="space-y-2 text-[13px]">
            {[
              ["University", profile.universityName],
              ["Department", profile.departmentName],
              ["Short department", profile.departmentShortName],
              ["Programme", profile.programmeName],
              ["Campus location", profile.campusLocation ?? "Not set"],
              ["Acronym", acronymDisplay(profile)],
              ["Portal title", profile.portalTitle],
              ["Time zone", profile.timeZone],
            ].map(([k, v]) => (
              <div key={k} className="flex flex-wrap gap-x-3 gap-y-0.5 border-b border-[var(--color-line-soft)]/70 pb-1.5">
                <dt className="w-36 shrink-0 text-[11.5px] font-semibold uppercase tracking-wide text-muted">{k}</dt>
                <dd className="min-w-0 flex-1 font-medium [overflow-wrap:anywhere]">{v}</dd>
              </div>
            ))}
          </dl>
        )}
      </Panel>

      <div className="min-w-0 space-y-4">
        <Panel
          title="Institution logo"
          sub="PNG or JPEG only · up to 500 KB · 16–2000 px · stored inside database backups."
          actions={<Badge tone={profile.activeLogo ? "pine" : "neutral"}>{profile.activeLogo ? "Active logo" : "No logo"}</Badge>}
        >
          {logoFeedback ? (
            <div
              role={logoFeedback.ok ? "status" : "alert"}
              aria-live="polite"
              className={`mb-3 rounded-md border-l-4 px-3 py-2 text-[12.5px] font-medium ${
                logoFeedback.ok
                  ? "border-[var(--color-pine)] bg-pine-tint text-[var(--color-pine)]"
                  : "border-[var(--color-clay)] bg-clay-tint text-[var(--color-clay)]"
              }`}
            >
              {logoFeedback.message}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-3.5 rounded-lg border border-dashed border-[var(--color-line)] bg-wash p-3">
            <div className="grid h-16 w-16 shrink-0 place-items-center rounded-md border border-[var(--color-line)] bg-white p-1.5">
              {profile.logoUrl ? (
                /* eslint-disable-next-line @next/next/no-img-element -- active institution logo */
                <img src={profile.logoUrl} alt="Active institution logo" className="max-h-full max-w-full object-contain" />
              ) : (
                <ImagePlus size={22} className="text-muted" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              {profile.activeLogo ? (
                <>
                  <p className="truncate text-[13px] font-semibold">{profile.activeLogo.fileName}</p>
                  <p className="text-[12px] text-muted">
                    {profile.activeLogo.contentType === "image/png" ? "PNG" : "JPEG"} · {profile.activeLogo.widthPx} × {profile.activeLogo.heightPx} px · {formatCertBytes(profile.activeLogo.byteSize)}
                  </p>
                  <p className="text-[11.5px] text-muted">
                    Uploaded {formatStamp(profile.activeLogo.uploadedAt)}{profile.activeLogo.uploadedByName ? ` by ${profile.activeLogo.uploadedByName}` : ""}
                  </p>
                </>
              ) : (
                <p className="text-[12.5px] text-ink-2">
                  No logo uploaded yet. Printed headers show university and department text only until a PNG or JPEG emblem is added.
                </p>
              )}
            </div>
          </div>

          {canEdit ? (
            <form onSubmit={onUploadLogo} className="mt-3 space-y-2.5">
              <div>
                <label htmlFor="inst-logo-file" className="mb-1 block text-[12px] font-semibold text-ink-2">
                  {profile.activeLogo ? "Replace logo (PNG or JPEG)" : "Upload logo (PNG or JPEG)"}
                </label>
                <input
                  ref={fileInputRef}
                  id="inst-logo-file"
                  name="logo"
                  type="file"
                  accept={INSTITUTION_LOGO_ACCEPT}
                  required
                  className="block w-full text-[12.5px] file:mr-3 file:rounded-md file:border file:border-[var(--color-line)] file:bg-white file:px-3 file:py-1.5 file:text-[12px] file:font-semibold file:text-[var(--color-ink)]"
                />
              </div>
              <div>
                <label htmlFor="inst-logo-reason" className="mb-1 block text-[12px] font-semibold text-ink-2">
                  Upload / removal note (optional)
                </label>
                <input
                  id="inst-logo-reason"
                  type="text"
                  maxLength={500}
                  value={logoReason}
                  onChange={(e) => setLogoReason(e.target.value)}
                  placeholder="e.g., Official transparent crest"
                  className={inputClass}
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="submit" disabled={logoPending} className={buttonClass.primary}>
                  {logoPending ? "Uploading…" : profile.activeLogo ? "Upload replacement" : "Upload logo"}
                </button>
                {profile.activeLogo ? (
                  <button type="button" disabled={logoPending} onClick={onRemoveLogo} className={buttonClass.danger}>
                    <Trash2 size={14} className="mr-1.5 inline" aria-hidden="true" />
                    Remove logo
                  </button>
                ) : null}
              </div>
            </form>
          ) : null}

          <p className="mt-2.5 text-[11.5px] text-muted">
            Replacing or removing a logo archives the previous bytes in database storage so already-published routines keep their original emblem. Certificate managers can import the active logo into Certificates with one click.
          </p>
        </Panel>

        <Panel
          title="Live printed header preview"
          sub="Individual Class Routine (TCH-02) · zero added vertical height."
        >
          <div className="rounded-md border border-[var(--color-line)] bg-white p-3 text-black">
            <p className="mb-2 font-mono text-[10px] uppercase tracking-widest text-muted">A4 Portrait Header Preview</p>
            <div className="grid grid-cols-1 items-center justify-items-center gap-2 border-b-2 border-black pb-2 text-center sm:grid-cols-[44px_minmax(0,1fr)_auto]">
              <div className="grid h-10 w-10 place-items-center">
                {previewHeader.logoUrl ? (
                  /* eslint-disable-next-line @next/next/no-img-element -- preview emblem */
                  <img src={previewHeader.logoUrl} alt="" className="max-h-10 max-w-10 object-contain" />
                ) : (
                  <span className="text-[10px] text-muted">—</span>
                )}
              </div>
              <div className="min-w-0">
                <p className="font-display text-[13px] font-bold leading-tight [overflow-wrap:anywhere]">{previewHeader.departmentName}</p>
                <p className="mt-0.5 font-display text-[11px] font-semibold leading-tight [overflow-wrap:anywhere]">{universityWithLocation(previewHeader)}</p>
                <p className="mt-1 font-display text-[11px] font-bold underline underline-offset-2">Individual Class Routine</p>
              </div>
              <div className="whitespace-nowrap border border-black px-1.5 py-0.5 text-right text-[9px] leading-tight sm:self-end">
                Effective date<br />Publication v1
              </div>
            </div>
          </div>
        </Panel>

        <Panel
          title="Profile change history"
          actions={
            <button
              type="button"
              onClick={() => {
                const next = !historyOpen;
                setHistoryOpen(next);
                if (next) void refreshHistory();
              }}
              aria-expanded={historyOpen}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-[var(--color-line)] bg-white px-2.5 text-[12px] font-semibold text-ink-2 hover:bg-wash"
            >
              <History size={13} aria-hidden="true" />
              {historyOpen ? "Hide history" : `View history (${history.length})`}
            </button>
          }
        >
          {!historyOpen ? (
            <p className="text-[12.5px] text-muted">
              {profile.updatedByName
                ? `Last updated ${formatStamp(profile.updatedAt)} by ${profile.updatedByName}.`
                : "Baseline profile from migration 0037 (no manual edits recorded yet)."}
            </p>
          ) : historyLoading ? (
            <p className="text-[12.5px] text-muted">Loading change history…</p>
          ) : history.length === 0 ? (
            <p className="text-[12.5px] text-muted">No profile edits recorded yet.</p>
          ) : (
            <ul className="space-y-2 text-[12px]">
              {history.map((item) => (
                <li key={item.id} className="rounded-r-md border-l-2 border-[var(--color-pine)] bg-wash px-2.5 py-1.5">
                  <p className="font-semibold text-[var(--color-ink)]">{item.summary}</p>
                  <p className="text-[11px] text-muted">
                    {item.actor} · {formatStamp(item.createdAt)} (Asia/Dhaka)
                    {item.reason ? ` · Note: ${item.reason}` : ""}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
