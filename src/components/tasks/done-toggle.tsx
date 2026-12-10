"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { setTaskDoneAction } from "@/lib/task-actions";
import type { ActionResult } from "@/lib/action-result";

/**
 * TASK-01B: the square Done button of a personal task (D-3, D-8). The result is announced with an Undo, and
 * focus stays on the button so the list can be worked through with the keyboard.
 */
export function DoneToggle({ id, title, done }: { id: number; title: string; done: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{ value: ActionResult; undo: boolean } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  // Shown at once; the server's answer then confirms it (or the failure puts it back).
  const [optimistic, setOptimistic] = useState<boolean | null>(null);
  const shown = optimistic ?? done;

  async function run(next: boolean, undo: boolean) {
    if (pending) return;
    setPending(true); setOptimistic(next);
    let value: ActionResult;
    try { value = await setTaskDoneAction(id, next); } catch { value = { ok: false, message: "The result could not be confirmed. Reload to check before trying again." }; }
    setPending(false);
    if (!value.ok) setOptimistic(null);
    setResult({ value, undo: value.ok && next && !undo });
    if (value.ok) router.refresh();
  }

  return <span className="contents">
    <button ref={button} type="button" disabled={pending} onClick={() => void run(!shown, false)} aria-pressed={shown}
      aria-label={shown ? `Reopen: ${title}` : `Mark done: ${title}`}
      className={`grid h-11 w-11 shrink-0 place-items-center rounded-md disabled:opacity-60 focus-visible:outline-offset-0 ${pending ? "cursor-wait" : ""}`}>
      <span aria-hidden="true" className={`grid h-[22px] w-[22px] place-items-center rounded-[5px] border-2 border-[var(--color-pine)] ${shown ? "bg-[var(--color-pine)] text-white" : "bg-white"}`}>
        {shown ? <Check size={14} strokeWidth={3} /> : null}</span>
    </button>
    <span role={result && !result.value.ok ? "alert" : "status"} className={result ? "order-last col-span-full mb-1 flex flex-wrap items-center gap-x-3 rounded-md bg-[var(--color-ink)] px-3 py-1.5 text-[12.5px] text-white" : "sr-only"}>
      {result?.value.message ?? ""}
      {result?.undo ? <button type="button" onClick={() => void run(false, true)} className="min-h-8 font-bold text-[#f3d9a8] underline underline-offset-2">Undo</button> : null}
    </span>
  </span>;
}
