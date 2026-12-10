"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { useConfirm } from "@/components/confirm-dialog";
import { deleteTaskAction, setChecklistItemAction, setTaskDoneAction } from "@/lib/task-actions";
import type { ActionResult } from "@/lib/action-result";

const quiet = "inline-flex min-h-11 items-center rounded-md border px-4 text-[13.5px] font-semibold disabled:opacity-60";

function useRun() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<ActionResult | null>(null);
  const status = useRef<HTMLDivElement>(null);
  async function run(work: () => Promise<ActionResult>, after?: (r: ActionResult) => void) {
    if (pending) return;
    setPending(true); setResult(null);
    let response: ActionResult;
    try { response = await work(); } catch { response = { ok: false, message: "The result could not be confirmed. Reload to see the current state before trying again." }; }
    setPending(false); setResult(response);
    if (response.ok) { if (after) after(response); else router.refresh(); }
    requestAnimationFrame(() => status.current?.focus());
  }
  const message = <div ref={status} tabIndex={-1} role={result && !result.ok ? "alert" : "status"}
    className={result ? `rounded-md border px-3 py-2 text-[13px] ${result.ok ? "border-[#b9ccb9] bg-pine-tint text-[var(--color-pine)]" : "border-[var(--color-clay)]/35 bg-clay-tint text-[var(--color-clay)]"}` : "sr-only"}>{result?.message ?? ""}</div>;
  return { pending, run, message, router };
}

/** Done or reopen, and delete after confirming; a repeating task can skip this one or stop repeating (D-3, D-5). */
export function TaskControls({ id, title, done, repeating, updatedAt }: { id: number; title: string; done: boolean; repeating: boolean; updatedAt: string }) {
  const { pending, run, message, router } = useRun();
  const [ask, dialog] = useConfirm();
  const remove = async (stop: boolean) => {
    const confirmed = await ask({ tone: "danger", title: `Delete “${title}”?`, confirmLabel: repeating && !done ? (stop ? "Delete and stop repeating" : "Delete this one") : "Delete",
      body: repeating && !done ? (stop ? "It is removed with its checklist and the series ends. This cannot be undone." : "It is removed with its checklist and the next one in the series is added. This cannot be undone.")
        : "It is removed with its checklist. This cannot be undone." });
    if (confirmed) await run(() => deleteTaskAction(id, stop, updatedAt), () => { router.push("/tasks"); router.refresh(); });
  };
  return <div className="space-y-2">
    {dialog}{message}
    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={pending} onClick={() => void run(() => setTaskDoneAction(id, !done, updatedAt))}
        className={done ? `${quiet} border-[var(--color-pine)] bg-white text-[var(--color-pine)]` : "inline-flex min-h-11 items-center gap-1.5 rounded-md bg-[var(--color-pine)] px-4 text-[13.5px] font-semibold text-white disabled:opacity-60"}>
        {done ? "Reopen" : <><Check size={15} aria-hidden="true" />Mark done</>}</button>
      {repeating && !done ? <>
        <button type="button" disabled={pending} onClick={() => void remove(false)} className={`${quiet} border-[var(--color-clay)] bg-white text-[var(--color-clay)]`}>Delete this one</button>
        <button type="button" disabled={pending} onClick={() => void remove(true)} className={`${quiet} border-[var(--color-clay)] bg-white text-[var(--color-clay)]`}>Delete and stop repeating</button>
      </> : <button type="button" disabled={pending} onClick={() => void remove(true)} className={`${quiet} border-[var(--color-clay)] bg-white text-[var(--color-clay)]`}>Delete</button>}
    </div>
  </div>;
}

/** Checklist items ticked one at a time, saved at once. The box changes immediately and reverts if the save fails. */
export function ChecklistTicker({ id, items }: { id: number; items: { position: number; text: string; done: boolean }[] }) {
  const { pending, run, message } = useRun();
  const [ticked, setTicked] = useState<Record<number, boolean>>({});
  const isDone = (item: { position: number; done: boolean }) => ticked[item.position] ?? item.done;
  async function toggle(position: number, done: boolean) {
    setTicked(prev => ({ ...prev, [position]: done }));
    let failed = false;
    await run(async () => { const r = await setChecklistItemAction(id, position, done); failed = !r.ok; return r; });
    if (failed) setTicked(prev => { const next = { ...prev }; delete next[position]; return next; });
  }
  return <div>
    <ul className="divide-y divide-dotted divide-[var(--color-line)]">{items.map(item => <li key={item.position}>
      <label className="flex min-h-11 cursor-pointer items-center gap-2.5 py-1 text-[13.5px]">
        <input type="checkbox" checked={isDone(item)} disabled={pending} onChange={e => void toggle(item.position, e.target.checked)} className="h-5 w-5 shrink-0 accent-[var(--color-pine)]" />
        <span className={isDone(item) ? "text-muted line-through" : ""}>{item.text}</span></label></li>)}</ul>
    <div className="mt-2">{message}</div>
  </div>;
}
