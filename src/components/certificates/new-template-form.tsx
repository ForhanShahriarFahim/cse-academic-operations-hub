"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Upload } from "lucide-react";
import { createTemplateAction } from "@/lib/certificate-actions";
import {
  CERT_BG_MAX_LABEL,
  CERT_CATEGORIES,
  CERT_CATEGORY_LABELS,
  CERT_IMAGE_ACCEPT,
  certImageSizeRefusal,
  type CertOrientation,
  type CertPageSize,
} from "@/lib/certificates";
import type { DeptOption } from "@/lib/certificate-store";

export function NewTemplateForm({ departments }: { departments: DeptOption[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [pageSize, setPageSize] = useState<CertPageSize>("a4");
  const [orientation, setOrientation] = useState<CertOrientation>("landscape");
  const [deptId, setDeptId] = useState(String(departments[0]?.id ?? ""));

  function onFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      setOrientation(img.naturalWidth >= img.naturalHeight ? "landscape" : "portrait");
      URL.revokeObjectURL(url);
    };
    img.onerror = () => URL.revokeObjectURL(url);
    img.src = url;
  }

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setError(null);
    setFieldErrors({});
    // Checked here too: a host can cut off an oversized request before the server could explain it.
    const background = fd.get("background");
    const tooLarge = background instanceof File ? certImageSizeRefusal(background, "background") : null;
    if (tooLarge) {
      setError(tooLarge);
      setFieldErrors({ background: [tooLarge] });
      return;
    }
    startTransition(async () => {
      const res = await createTemplateAction(fd);
      if (!res.ok) {
        setError(res.message);
        if (res.outcome?.kind === "validation") setFieldErrors(res.outcome.fieldErrors);
        return;
      }
      const id = res.outcome?.kind === "success" ? res.outcome.entityId : null;
      router.push(id ? `/certificates/templates/${id}/design` : "/certificates");
      router.refresh();
    });
  }

  const errText = (key: string) => fieldErrors[key]?.[0] ?? null;

  return (
    <form onSubmit={onSubmit} className="max-w-2xl space-y-4 rounded-lg border border-[var(--color-line)] bg-white p-5">
      {error ? (
        <div role="alert" className="rounded-md border-l-4 border-[var(--color-clay)] bg-clay-tint px-4 py-2.5 text-[13.5px] font-medium text-[var(--color-clay)]">
          {error}
        </div>
      ) : null}

      {departments.length > 1 ? (
        <label className="block text-[13px] font-semibold text-ink-2">
          Department
          <select
            name="departmentId"
            value={deptId}
            onChange={(e) => setDeptId(e.target.value)}
            className="mt-1 block min-h-11 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-[13.5px] font-normal"
          >
            {departments.map((d) => <option key={d.id} value={d.id}>{d.code} — {d.name}</option>)}
          </select>
        </label>
      ) : (
        <input type="hidden" name="departmentId" value={deptId} />
      )}

      <label className="block text-[13px] font-semibold text-ink-2">
        Template name *
        <input
          name="name"
          type="text"
          required
          minLength={2}
          maxLength={120}
          placeholder="e.g. CSE Workshop Participation 2026"
          aria-invalid={Boolean(errText("name"))}
          className="mt-1 block min-h-11 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-[13.5px] font-normal"
        />
        {errText("name") ? <span className="mt-1 block text-[12px] font-normal text-[var(--color-clay)]">{errText("name")}</span> : null}
      </label>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block text-[13px] font-semibold text-ink-2">
          Category *
          <select
            name="category"
            defaultValue="participation"
            className="mt-1 block min-h-11 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-[13.5px] font-normal"
          >
            {CERT_CATEGORIES.map((c) => <option key={c} value={c}>{CERT_CATEGORY_LABELS[c]}</option>)}
          </select>
        </label>

        <label className="block text-[13px] font-semibold text-ink-2">
          Serial prefix *
          <input
            name="serialPrefix"
            type="text"
            required
            defaultValue="CSE-CERT"
            minLength={2}
            maxLength={20}
            pattern="[A-Za-z0-9][A-Za-z0-9\-]{1,19}"
            aria-invalid={Boolean(errText("serialPrefix"))}
            className="mt-1 block min-h-11 w-full rounded-md border border-[var(--color-line)] bg-white px-3 font-mono text-[13.5px] uppercase"
          />
          <span className="mt-1 block text-[12px] font-normal text-muted">
            Serials look like <span className="font-mono">CSE-CERT-2026-0001</span>.
          </span>
          {errText("serialPrefix") ? <span className="mt-0.5 block text-[12px] font-normal text-[var(--color-clay)]">{errText("serialPrefix")}</span> : null}
        </label>
      </div>

      <label className="block text-[13px] font-semibold text-ink-2">
        Description (optional)
        <textarea
          name="description"
          rows={2}
          maxLength={500}
          placeholder="Notes on when to use this template."
          className="mt-1 block w-full rounded-md border border-[var(--color-line)] bg-white px-3 py-2 text-[13.5px] font-normal"
        />
      </label>

      <label className="block text-[13px] font-semibold text-ink-2">
        Certificate background artwork (PNG or JPEG, up to {CERT_BG_MAX_LABEL}) *
        <input
          name="background"
          type="file"
          required
          accept={CERT_IMAGE_ACCEPT}
          onChange={onFileChange}
          aria-invalid={Boolean(errText("background"))}
          className="mt-1 block min-h-11 w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 py-2 text-[13px] font-normal"
        />
        <span className="mt-1 block text-[12px] font-normal text-muted">
          Export your design from Canva, Illustrator, PowerPoint or Word as PNG or JPEG (300 DPI recommended, up to 6000 × 6000 px).
        </span>
        {errText("background") ? <span className="mt-0.5 block text-[12px] font-normal text-[var(--color-clay)]">{errText("background")}</span> : null}
      </label>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block text-[13px] font-semibold text-ink-2">
          Page size
          <select
            name="pageSize"
            value={pageSize}
            onChange={(e) => setPageSize(e.target.value as CertPageSize)}
            className="mt-1 block min-h-11 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-[13.5px] font-normal"
          >
            <option value="a4">A4 (297 × 210 mm)</option>
            <option value="letter">Letter (279.4 × 215.9 mm)</option>
          </select>
        </label>

        <label className="block text-[13px] font-semibold text-ink-2">
          Orientation
          <select
            name="orientation"
            value={orientation}
            onChange={(e) => setOrientation(e.target.value as CertOrientation)}
            className="mt-1 block min-h-11 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-[13.5px] font-normal"
          >
            <option value="landscape">Landscape</option>
            <option value="portrait">Portrait</option>
          </select>
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-3 pt-2">
        <button
          type="submit"
          disabled={pending}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-md bg-[var(--color-pine)] px-4 text-[13.5px] font-semibold text-white hover:bg-[var(--color-pine-2)] disabled:opacity-60"
        >
          <Upload size={15} aria-hidden="true" />
          {pending ? "Creating…" : "Create Draft v1 & open designer"}
        </button>
        <Link href="/certificates" className="inline-flex min-h-11 items-center rounded-md border border-[var(--color-line)] bg-white px-4 text-[13.5px] font-semibold text-[var(--color-ink)] hover:bg-wash">
          Cancel
        </Link>
      </div>
    </form>
  );
}
