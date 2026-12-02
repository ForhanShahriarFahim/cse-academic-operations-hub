"use client";

import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useConfirm } from "@/components/confirm-dialog";
import { cancelLeaveAction, decideLeaveAction, withdrawLeaveAction } from "@/lib/leave-actions";
import { COMMENT_MAX, REASON_MIN } from "@/lib/leave";
import type { ActionResult } from "@/lib/action-result";

type Allowed = { decide: boolean; withdraw: boolean; cancel: boolean; cancelNeedsReason: boolean; selfDecision: boolean };

/** LEAVE-01A: decide, withdraw or cancel one application. The server rechecks every rule (D-5). */
export function RequestActions({ id, updatedAt, allowed, warning, unarranged }: { id: number; updatedAt: string; allowed: Allowed; warning: string | null; unarranged: number }) {
  const htmlId = useId();
  const router = useRouter();
  const [ask, dialog] = useConfirm();
  const [comment, setComment] = useState("");
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<ActionResult | null>(null);
  const status = useRef<HTMLDivElement>(null);
  const fieldError = result?.outcome?.kind === "validation" ? result.outcome.fieldErrors.comment?.[0] : undefined;

  async function run(work: () => Promise<ActionResult>) {
    if (pending) return;
    setPending(true); setResult(null);
    let response: ActionResult;
    try { response = await work(); } catch { response = { ok: false, message: "The result could not be confirmed. Reload to see the current state before trying again." }; }
    setPending(false); setResult(response);
    if (response.ok) { setComment(""); router.refresh(); }
    requestAnimationFrame(() => status.current?.focus());
  }

  if (!allowed.decide && !allowed.withdraw && !allowed.cancel) {
    return allowed.selfDecision ? <p className="rounded-md bg-gold-tint px-3 py-2 text-[13px] text-gold-text">You cannot decide your own leave. Another approver decides it.</p> : null;
  }
  const commentLabel = allowed.decide ? "Comment" : "Reason";
  const commentHint = allowed.decide ? `Optional to approve; required to reject (${REASON_MIN}–${COMMENT_MAX} characters).`
    : allowed.cancel && allowed.cancelNeedsReason ? `Required, because this leave has started (${REASON_MIN}–${COMMENT_MAX} characters).` : `Optional (${REASON_MIN}–${COMMENT_MAX} characters).`;

  return <div className="space-y-3">
    {dialog}
    <div ref={status} tabIndex={-1} role={result && !result.ok ? "alert" : "status"}
      className={result ? `rounded-md border px-3 py-2 text-[13px] ${result.ok ? "border-[#b9ccb9] bg-pine-tint text-[var(--color-pine)]" : "border-[var(--color-clay)]/35 bg-clay-tint text-[var(--color-clay)]"}` : "sr-only"}>{result?.message ?? ""}</div>
    {(allowed.decide || allowed.cancel) && <label className="block text-[13px] font-semibold">{commentLabel}
      <textarea rows={2} value={comment} onChange={e => setComment(e.target.value)} maxLength={COMMENT_MAX + 50}
        aria-invalid={fieldError ? true : undefined} aria-describedby={`${htmlId}-hint`}
        className="mt-1 block w-full rounded-md border border-[#818f83] bg-white px-2.5 py-2 text-[13.5px] font-normal" />
      <span id={`${htmlId}-hint`} className={`mt-1 block text-[11.5px] ${fieldError ? "font-semibold text-[var(--color-clay)]" : "font-normal text-muted"}`}>{fieldError ?? commentHint}</span></label>}
    <div className="flex flex-wrap gap-2">
      {allowed.decide && <>
        <button type="button" disabled={pending} onClick={() => void (async () => {
          if (!await ask({ title: "Approve this leave?", tone: "primary", confirmLabel: "Approve",
            body: <>The teacher will show as on leave on these dates and cannot be chosen as a substitute then.{warning ? <> {warning}</> : null}{unarranged ? <> {unarranged} class(es) are not arranged yet; the routine coordinator arranges them.</> : null}</> })) return;
          await run(() => decideLeaveAction(id, "approve", comment, updatedAt));
        })()} className="inline-flex min-h-11 items-center rounded-md bg-[var(--color-pine)] px-4 text-[13.5px] font-semibold text-white disabled:opacity-60">Approve</button>
        <button type="button" disabled={pending} onClick={() => void run(() => decideLeaveAction(id, "reject", comment, updatedAt))}
          className="inline-flex min-h-11 items-center rounded-md border border-[var(--color-clay)] bg-white px-4 text-[13.5px] font-semibold text-[var(--color-clay)] disabled:opacity-60">Reject</button>
      </>}
      {allowed.withdraw && <button type="button" disabled={pending} onClick={() => void (async () => {
        if (!await ask({ title: "Withdraw this application?", confirmLabel: "Withdraw", body: "It stays in the history as withdrawn and no longer counts as pending." })) return;
        await run(() => withdrawLeaveAction(id, updatedAt));
      })()} className="inline-flex min-h-11 items-center rounded-md border border-[var(--color-clay)] bg-white px-4 text-[13.5px] font-semibold text-[var(--color-clay)] disabled:opacity-60">Withdraw</button>}
      {allowed.cancel && <button type="button" disabled={pending} onClick={() => void (async () => {
        if (!await ask({ title: "Cancel this leave?", confirmLabel: "Cancel leave", body: "It no longer counts towards the balance, and the teacher is available again. Class changes made for this leave stay in place; review them on Class changes." })) return;
        await run(() => cancelLeaveAction(id, comment, updatedAt));
      })()} className="inline-flex min-h-11 items-center rounded-md border border-[var(--color-clay)] bg-white px-4 text-[13.5px] font-semibold text-[var(--color-clay)] disabled:opacity-60">Cancel leave</button>}
    </div>
  </div>;
}
