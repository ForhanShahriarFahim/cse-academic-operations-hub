"use client";

/**
 * ATT-03B roll-call ergonomics: four large status buttons per student (a radio
 * group operable by arrow keys), the live count and the unsaved-changes guard.
 */
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import type { AttendanceStatus } from "@/lib/attendance";
import type { Tally } from "@/lib/attendance-schedule";

const OPTIONS: Array<{ value: AttendanceStatus; letter: string; word: string; on: string }> = [
  { value: "present", letter: "P", word: "Present", on: "bg-[var(--color-pine)] text-white shadow-[inset_0_-4px_0_#0b2817]" },
  { value: "absent", letter: "A", word: "Absent", on: "bg-[var(--color-clay)] text-white shadow-[inset_0_-4px_0_#6e2311]" },
  { value: "late", letter: "L", word: "Late", on: "bg-[var(--color-gold-text)] text-white shadow-[inset_0_-4px_0_#4b320b]" },
  { value: "excused", letter: "E", word: "Excused", on: "bg-[var(--color-ink-2)] text-white shadow-[inset_0_-4px_0_#141d18]" },
];

/** One student's mark: a labelled radio group; arrows move and select, Tab leaves the group. */
export function StatusButtons({ label, value, disabled, onChange }: { label: string; value: AttendanceStatus; disabled?: boolean; onChange: (next: AttendanceStatus) => void }) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  function key(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = (index + step + OPTIONS.length) % OPTIONS.length;
    onChange(OPTIONS[next].value);
    refs.current[next]?.focus();
  }
  return <div role="radiogroup" aria-label={label} className="grid w-full grid-cols-4 overflow-hidden rounded-md border border-[#818f83] sm:inline-grid sm:w-auto">
    {OPTIONS.map((option, index) => {
      const checked = value === option.value;
      return <button key={option.value} ref={element => { refs.current[index] = element; }} type="button" role="radio" aria-checked={checked} disabled={disabled}
        tabIndex={checked ? 0 : -1} onClick={() => onChange(option.value)} onKeyDown={event => key(event, index)}
        className={`min-h-11 min-w-0 border-l border-[var(--color-line)] px-1 py-1 text-[10.5px] leading-tight first:border-l-0 sm:min-w-[3.4rem] sm:px-2 sm:text-[11px] ${checked ? `${option.on} font-semibold` : "bg-white text-[var(--color-ink)]"} disabled:opacity-60`}>
        <span aria-hidden="true" className="block text-[15px] font-bold leading-none">{option.letter}</span>{option.word}
      </button>;
    })}
  </div>;
}

/** Whole-session counts; announced politely only after marking pauses. */
export function LiveTally({ counts, unsaved, compact }: { counts: Tally; unsaved: number; compact?: boolean }) {
  const words = `Present ${counts.present}, Absent ${counts.absent}, Late ${counts.late}, Excused ${counts.excused}${unsaved ? `, ${unsaved} unsaved change${unsaved === 1 ? "" : "s"}` : ""}`;
  const [announced, setAnnounced] = useState(words);
  useEffect(() => { const timer = window.setTimeout(() => setAnnounced(words), 900); return () => window.clearTimeout(timer); }, [words]);
  const item = (letter: string, word: string, count: number) => <span className="whitespace-nowrap">{compact ? <span aria-hidden="true">{letter}</span> : word} <b className="tabular-nums">{count}</b></span>;
  return <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px]">
    <span aria-hidden="true" className="contents">
      {item("P", "Present", counts.present)}{item("A", "Absent", counts.absent)}{item("L", "Late", counts.late)}{item("E", "Excused", counts.excused)}
      {unsaved > 0 && <span className="font-semibold text-[var(--color-gold-text)]">{unsaved} unsaved{compact ? "" : ` change${unsaved === 1 ? "" : "s"}`}</span>}
    </span>
    <span className="sr-only" aria-live="polite">{announced}</span>
  </div>;
}

/**
 * Warns before unsaved marks are lost: closing or reloading the tab (browser prompt)
 * and following an in-page link (accessible confirm, then client navigation).
 */
export function useUnsavedGuard(dirty: boolean, ask: (count: string) => Promise<boolean>, describe: string) {
  const router = useRouter();
  useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    const click = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!anchor || anchor.target === "_blank" || anchor.hasAttribute("download")) return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      event.preventDefault(); event.stopPropagation();
      ask(describe).then(leave => { if (leave) router.push(url.pathname + url.search + url.hash); });
    };
    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", click, true);
    return () => { window.removeEventListener("beforeunload", beforeUnload); document.removeEventListener("click", click, true); };
  }, [dirty, ask, describe, router]);
}
