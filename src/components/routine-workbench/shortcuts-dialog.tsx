"use client";

import { useEffect, useId, useRef } from "react";
import { Keyboard, X } from "lucide-react";
import { visibleShortcutGroups } from "@/lib/routine-keyboard";

export function ShortcutsDialog({
  open,
  canManageRoutine,
  singleKeyEnabled,
  onToggleSingleKey,
  onClose,
}: {
  open: boolean;
  canManageRoutine: boolean;
  singleKeyEnabled: boolean;
  onToggleSingleKey: (enabled: boolean) => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const groups = visibleShortcutGroups(canManageRoutine);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);

  if (!open) return null;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(event) => {
        if (event.target !== dialogRef.current) return;
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current) onClose();
      }}
      className="no-print m-auto max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-xl overflow-y-auto rounded-lg border border-[var(--color-line)] bg-sheet p-0 text-[var(--color-ink)] shadow-2xl backdrop:bg-[rgba(16,29,22,0.35)]"
    >
      <div className="flex items-center justify-between gap-3 border-b border-[var(--color-line-soft)] bg-wash px-4 py-3">
        <div className="flex items-center gap-2">
          <Keyboard size={16} aria-hidden="true" className="shrink-0 text-[var(--color-pine)]" />
          <h2 id={titleId} className="font-display text-[17px] font-semibold leading-snug">
            Keyboard shortcuts
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close keyboard shortcuts"
          className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-[var(--color-line)] bg-sheet px-2.5 text-[13px] font-medium text-[var(--color-ink)] hover:bg-wash"
        >
          <X size={14} aria-hidden="true" />
          <span>Close</span>
        </button>
      </div>

      <div className="space-y-4 px-4 py-4">
        {groups.map((group) => (
          <section key={group.id} aria-labelledby={`shortcuts-${group.id}`}>
            <h3 id={`shortcuts-${group.id}`} className="text-[12.5px] font-semibold tracking-wide text-[var(--color-pine)]">
              {group.title}
            </h3>
            <ul className="mt-1.5 divide-y divide-[var(--color-line-soft)] border-t border-[var(--color-line-soft)]">
              {group.entries.map((entry) => (
                <li
                  key={entry.description}
                  className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 py-2 text-[13px]"
                >
                  <span className="text-[var(--color-ink)]">{entry.description}</span>
                  <span className="inline-flex flex-wrap items-center gap-1">
                    {entry.keys.map((k) => (
                      <kbd
                        key={k}
                        className="inline-flex min-w-[24px] items-center justify-center rounded border border-[var(--color-line)] border-b-2 bg-white px-1.5 py-0.5 font-mono text-[11.5px] font-semibold text-[var(--color-ink)]"
                      >
                        {k}
                      </kbd>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}

        {!canManageRoutine ? (
          <p className="rounded-md border border-[var(--color-line)] bg-wash px-3 py-2 text-[12.5px] text-ink-2">
            View only — editing shortcuts are available to routine coordinators.
          </p>
        ) : null}

        <div className="rounded-md border border-[var(--color-line)] bg-wash px-3 py-2.5">
          <label className="flex cursor-pointer items-start gap-2.5 text-[13px]">
            <input
              type="checkbox"
              checked={singleKeyEnabled}
              onChange={(event) => onToggleSingleKey(event.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-pine)]"
            />
            <span>
              <span className="block font-semibold text-[var(--color-ink)]">Enable single-key shortcuts</span>
              <span className="mt-0.5 block text-[12.5px] text-ink-2">
                Turn off if using voice dictation or assistive tools that send single letters. Grid arrow keys, Home/End,
                Enter, Esc{canManageRoutine ? ", Ctrl+Z" : ""}, and the toolbar Shortcuts button always stay active. Saved in this browser only.
              </span>
            </span>
          </label>
        </div>

        <p className="text-[12px] text-ink-2">
          Single-key shortcuts never fire while typing in search, form inputs, pickers, or open dialogs. Arrow-key grid
          navigation applies to the desktop day grid (1024 px and wider).
        </p>
      </div>
    </dialog>
  );
}
