/**
 * Pure, database-free keyboard navigation, inline Keyboard Move state machine,
 * and shortcut resolution for the Routine builder (RB-02D / #33 L5).
 *
 * Keeps roving-tabindex traversal, timeline midpoint affinity, WCAG 2.1.4
 * single-key gating, and role isolation deterministic and testable without a DB.
 */
import type { MeetingView } from "./serialize";
import { overlaps } from "./time";
import { daysFor, periodsFor, type TimeGrid } from "./time-grid";
import type { BuilderRowMode } from "./routine-resource-projection";

export const SINGLE_KEY_SHORTCUTS_STORAGE_KEY = "routine-builder.single-key-shortcuts";

// ---------------------------------------------------------------------------
// 1. Batches grid 2D roving-tabindex navigation
// ---------------------------------------------------------------------------

export interface BatchNavItem {
  key: string;
  rowIndex: number;
  batchId: number;
  slotFirst: number;
  slotLast: number;
  stackIndex: number;
  kind: "class" | "add";
  meetingId?: number;
  slotStart?: number;
}

export interface BatchNavResult {
  nextKey: string;
  preferredSlot: number;
}

export function resolveActiveBatchKey(
  items: readonly BatchNavItem[],
  currentKey: string | null,
  lastCoords?: { rowIndex: number; slotFirst: number } | null,
): string | null {
  if (items.length === 0) return null;
  if (currentKey && items.some((item) => item.key === currentKey)) return currentKey;
  if (!lastCoords) return items[0].key;

  let best = items[0];
  let bestScore = Number.POSITIVE_INFINITY;
  for (const item of items) {
    const rowDist = Math.abs(item.rowIndex - lastCoords.rowIndex);
    const slotDist = Math.abs(item.slotFirst - lastCoords.slotFirst);
    const score = rowDist * 1000 + slotDist * 10 + item.stackIndex;
    if (score < bestScore) {
      bestScore = score;
      best = item;
    }
  }
  return best.key;
}

function pickBatchRowTarget(
  rowItems: readonly BatchNavItem[],
  targetSlot: number,
  fromBelow: boolean,
): BatchNavItem {
  const covering = rowItems.filter((item) => item.slotFirst <= targetSlot && item.slotLast >= targetSlot);
  if (covering.length > 0) {
    const sorted = [...covering].sort((a, b) =>
      fromBelow ? b.stackIndex - a.stackIndex : a.stackIndex - b.stackIndex,
    );
    return sorted[0];
  }

  let best = rowItems[0];
  let bestDist = Number.POSITIVE_INFINITY;
  for (const item of rowItems) {
    const center = (item.slotFirst + item.slotLast) / 2;
    const dist = Math.abs(center - targetSlot);
    const better =
      dist < bestDist ||
      (dist === bestDist && item.slotFirst < best.slotFirst) ||
      (dist === bestDist &&
        item.slotFirst === best.slotFirst &&
        (fromBelow ? item.stackIndex > best.stackIndex : item.stackIndex < best.stackIndex));
    if (better) {
      bestDist = dist;
      best = item;
    }
  }
  return best;
}

export function navigateBatchGrid(
  items: readonly BatchNavItem[],
  currentKey: string,
  key: string,
  options: { ctrlOrMeta?: boolean; preferredSlot?: number | null } = {},
): BatchNavResult | null {
  if (
    key !== "ArrowRight" &&
    key !== "ArrowLeft" &&
    key !== "ArrowDown" &&
    key !== "ArrowUp" &&
    key !== "Home" &&
    key !== "End"
  ) {
    return null;
  }

  const current = items.find((item) => item.key === currentKey);
  if (!current) return null;

  const sameRow = items
    .filter((item) => item.rowIndex === current.rowIndex)
    .sort((a, b) => a.slotFirst - b.slotFirst || a.stackIndex - b.stackIndex);
  const targetSlot = options.preferredSlot ?? current.slotFirst;

  if (key === "Home") {
    const next = options.ctrlOrMeta ? items[0] : sameRow[0];
    return { nextKey: next.key, preferredSlot: next.slotFirst };
  }
  if (key === "End") {
    const next = options.ctrlOrMeta ? items[items.length - 1] : sameRow[sameRow.length - 1];
    return { nextKey: next.key, preferredSlot: next.slotFirst };
  }
  if (key === "ArrowRight") {
    const next = sameRow.find((item) => item.slotFirst > current.slotFirst);
    if (!next) return { nextKey: current.key, preferredSlot: current.slotFirst };
    return { nextKey: next.key, preferredSlot: next.slotFirst };
  }
  if (key === "ArrowLeft") {
    const prevCandidates = sameRow
      .filter((item) => item.slotFirst < current.slotFirst)
      .sort((a, b) => b.slotFirst - a.slotFirst || a.stackIndex - b.stackIndex);
    const next = prevCandidates[0];
    if (!next) return { nextKey: current.key, preferredSlot: current.slotFirst };
    return { nextKey: next.key, preferredSlot: next.slotFirst };
  }
  if (key === "ArrowDown") {
    const nextStacked = sameRow.find(
      (item) => item.slotFirst === current.slotFirst && item.stackIndex > current.stackIndex,
    );
    if (nextStacked) return { nextKey: nextStacked.key, preferredSlot: targetSlot };

    const nextRowIndex = items
      .map((item) => item.rowIndex)
      .filter((rowIndex) => rowIndex > current.rowIndex)
      .sort((a, b) => a - b)[0];
    if (nextRowIndex == null) return { nextKey: current.key, preferredSlot: targetSlot };

    const nextRowItems = items.filter((item) => item.rowIndex === nextRowIndex);
    const next = pickBatchRowTarget(nextRowItems, targetSlot, false);
    return { nextKey: next.key, preferredSlot: targetSlot };
  }

  // ArrowUp
  const prevStacked = sameRow
    .filter((item) => item.slotFirst === current.slotFirst && item.stackIndex < current.stackIndex)
    .sort((a, b) => b.stackIndex - a.stackIndex)[0];
  if (prevStacked) return { nextKey: prevStacked.key, preferredSlot: targetSlot };

  const prevRowIndex = items
    .map((item) => item.rowIndex)
    .filter((rowIndex) => rowIndex < current.rowIndex)
    .sort((a, b) => b - a)[0];
  if (prevRowIndex == null) return { nextKey: current.key, preferredSlot: targetSlot };

  const prevRowItems = items.filter((item) => item.rowIndex === prevRowIndex);
  const next = pickBatchRowTarget(prevRowItems, targetSlot, true);
  return { nextKey: next.key, preferredSlot: targetSlot };
}

// ---------------------------------------------------------------------------
// 2. Teachers & Rooms timeline roving-tabindex navigation
// ---------------------------------------------------------------------------

export interface ResourceNavItem {
  key: string;
  rowIndex: number;
  rowId: number;
  start: number;
  end: number;
  lane: number;
  kind: "meeting" | "external" | "maintenance" | "preset" | "fit" | "gap";
  meetingId?: number;
}

export interface ResourceNavResult {
  nextKey: string;
  preferredMinute: number;
}

const midpoint = (item: Pick<ResourceNavItem, "start" | "end">) => (item.start + item.end) / 2;

export function sortResourceRowItems<T extends Pick<ResourceNavItem, "start" | "end" | "lane" | "key">>(
  items: readonly T[],
): T[] {
  return [...items].sort(
    (a, b) => a.start - b.start || a.lane - b.lane || a.end - b.end || a.key.localeCompare(b.key),
  );
}

export function resolveActiveResourceKey(
  items: readonly ResourceNavItem[],
  currentKey: string | null,
  lastCoords?: { rowIndex: number; minute: number } | null,
): string | null {
  if (items.length === 0) return null;
  if (currentKey && items.some((item) => item.key === currentKey)) return currentKey;
  if (!lastCoords) return items[0].key;

  let best = items[0];
  let bestScore = Number.POSITIVE_INFINITY;
  for (const item of items) {
    const rowDist = Math.abs(item.rowIndex - lastCoords.rowIndex);
    const minDist = Math.abs(midpoint(item) - lastCoords.minute);
    const score = rowDist * 10000 + minDist;
    if (score < bestScore) {
      bestScore = score;
      best = item;
    }
  }
  return best.key;
}

function pickResourceRowTarget(
  rowItems: readonly ResourceNavItem[],
  targetMinute: number,
  fromBelow: boolean,
): ResourceNavItem {
  let best = rowItems[0];
  let bestDist = Number.POSITIVE_INFINITY;
  for (const item of rowItems) {
    const dist = Math.abs(midpoint(item) - targetMinute);
    const better =
      dist < bestDist ||
      (dist === bestDist && (fromBelow ? item.lane > best.lane : item.lane < best.lane)) ||
      (dist === bestDist && item.lane === best.lane && item.start < best.start);
    if (better) {
      bestDist = dist;
      best = item;
    }
  }
  return best;
}

export function navigateResourceGrid(
  items: readonly ResourceNavItem[],
  currentKey: string,
  key: string,
  options: { ctrlOrMeta?: boolean; preferredMinute?: number | null } = {},
): ResourceNavResult | null {
  if (
    key !== "ArrowRight" &&
    key !== "ArrowLeft" &&
    key !== "ArrowDown" &&
    key !== "ArrowUp" &&
    key !== "Home" &&
    key !== "End"
  ) {
    return null;
  }

  const current = items.find((item) => item.key === currentKey);
  if (!current) return null;

  const sameRow = sortResourceRowItems(items.filter((item) => item.rowIndex === current.rowIndex));
  const targetMinute = options.preferredMinute ?? midpoint(current);

  if (key === "Home") {
    const next = options.ctrlOrMeta ? items[0] : sameRow[0];
    return { nextKey: next.key, preferredMinute: midpoint(next) };
  }
  if (key === "End") {
    const next = options.ctrlOrMeta ? items[items.length - 1] : sameRow[sameRow.length - 1];
    return { nextKey: next.key, preferredMinute: midpoint(next) };
  }
  if (key === "ArrowRight") {
    const idx = sameRow.findIndex((item) => item.key === current.key);
    const next = idx >= 0 && idx + 1 < sameRow.length ? sameRow[idx + 1] : current;
    return { nextKey: next.key, preferredMinute: midpoint(next) };
  }
  if (key === "ArrowLeft") {
    const idx = sameRow.findIndex((item) => item.key === current.key);
    const next = idx > 0 ? sameRow[idx - 1] : current;
    return { nextKey: next.key, preferredMinute: midpoint(next) };
  }
  if (key === "ArrowDown") {
    const lowerLane = sameRow
      .filter(
        (item) =>
          item.lane > current.lane && overlaps(current.start, current.end, item.start, item.end),
      )
      .sort(
        (a, b) =>
          a.lane - b.lane || Math.abs(midpoint(a) - targetMinute) - Math.abs(midpoint(b) - targetMinute),
      )[0];
    if (lowerLane) return { nextKey: lowerLane.key, preferredMinute: targetMinute };

    const nextRowIndex = items
      .map((item) => item.rowIndex)
      .filter((rowIndex) => rowIndex > current.rowIndex)
      .sort((a, b) => a - b)[0];
    if (nextRowIndex == null) return { nextKey: current.key, preferredMinute: targetMinute };

    const nextRowItems = items.filter((item) => item.rowIndex === nextRowIndex);
    const next = pickResourceRowTarget(nextRowItems, targetMinute, false);
    return { nextKey: next.key, preferredMinute: targetMinute };
  }

  // ArrowUp
  const upperLane = sameRow
    .filter(
      (item) =>
        item.lane < current.lane && overlaps(current.start, current.end, item.start, item.end),
    )
    .sort(
      (a, b) =>
        b.lane - a.lane || Math.abs(midpoint(a) - targetMinute) - Math.abs(midpoint(b) - targetMinute),
    )[0];
  if (upperLane) return { nextKey: upperLane.key, preferredMinute: targetMinute };

  const prevRowIndex = items
    .map((item) => item.rowIndex)
    .filter((rowIndex) => rowIndex < current.rowIndex)
    .sort((a, b) => b - a)[0];
  if (prevRowIndex == null) return { nextKey: current.key, preferredMinute: targetMinute };

  const prevRowItems = items.filter((item) => item.rowIndex === prevRowIndex);
  const next = pickResourceRowTarget(prevRowItems, targetMinute, true);
  return { nextKey: next.key, preferredMinute: targetMinute };
}

// ---------------------------------------------------------------------------
// 3. Inline Keyboard Move state machine (M on Batches grid)
// ---------------------------------------------------------------------------

export interface KeyboardMoveSlot {
  start: number;
  end: number;
}

export interface KeyboardMoveState {
  meetingId: number;
  batchId: number;
  originDay: number;
  originStart: number;
  duration: number;
  targetDay: number;
  targetSlotIndex: number;
  targetStart: number;
  targetEnd: number;
  availableDays: number[];
  slots: KeyboardMoveSlot[];
}

export function startKeyboardMove(
  meeting: Pick<MeetingView, "id" | "dayOfWeek" | "startMinutes" | "endMinutes" | "audiences">,
  batchId: number,
  grid: TimeGrid,
): KeyboardMoveState | null {
  const duration = meeting.endMinutes - meeting.startMinutes;
  if (duration <= 0) return null;

  const allDays = daysFor(grid, meeting.audiences);
  const availableDays = allDays.filter((day) => periodsFor(grid, meeting.audiences, day).length > 0);
  const slots = periodsFor(grid, meeting.audiences, meeting.dayOfWeek);
  if (slots.length === 0) return null;

  let originSlotIndex = slots.findIndex((slot) => slot.start === meeting.startMinutes);
  if (originSlotIndex < 0) {
    originSlotIndex = 0;
    for (let i = 1; i < slots.length; i++) {
      if (
        Math.abs(slots[i].start - meeting.startMinutes) <
        Math.abs(slots[originSlotIndex].start - meeting.startMinutes)
      ) {
        originSlotIndex = i;
      }
    }
  }

  return {
    meetingId: meeting.id,
    batchId,
    originDay: meeting.dayOfWeek,
    originStart: meeting.startMinutes,
    duration,
    targetDay: meeting.dayOfWeek,
    targetSlotIndex: originSlotIndex,
    targetStart: meeting.startMinutes,
    targetEnd: meeting.endMinutes,
    availableDays: availableDays.includes(meeting.dayOfWeek)
      ? availableDays
      : [...availableDays, meeting.dayOfWeek].sort((a, b) => a - b),
    slots: slots.map((slot) => ({ start: slot.start, end: slot.end })),
  };
}

export function stepKeyboardMoveSlot(state: KeyboardMoveState, delta: -1 | 1): KeyboardMoveState {
  if (state.slots.length === 0) return state;
  const nextIndex = Math.max(0, Math.min(state.slots.length - 1, state.targetSlotIndex + delta));
  if (nextIndex === state.targetSlotIndex && state.targetStart === state.slots[nextIndex].start) {
    return state;
  }
  const slot = state.slots[nextIndex];
  return {
    ...state,
    targetSlotIndex: nextIndex,
    targetStart: slot.start,
    targetEnd: slot.start + state.duration,
  };
}

export function stepKeyboardMoveDay(
  state: KeyboardMoveState,
  meeting: Pick<MeetingView, "audiences">,
  grid: TimeGrid,
  delta: -1 | 1,
): KeyboardMoveState {
  const currentIdx = state.availableDays.indexOf(state.targetDay);
  if (currentIdx < 0) return state;
  const nextIdx = currentIdx + delta;
  if (nextIdx < 0 || nextIdx >= state.availableDays.length) return state;

  const nextDay = state.availableDays[nextIdx];
  const nextSlots = periodsFor(grid, meeting.audiences, nextDay).map((slot) => ({
    start: slot.start,
    end: slot.end,
  }));
  if (nextSlots.length === 0) return state;

  const mappedIndex = Math.min(state.targetSlotIndex, nextSlots.length - 1);
  const slot = nextSlots[mappedIndex];
  return {
    ...state,
    targetDay: nextDay,
    targetSlotIndex: mappedIndex,
    targetStart: slot.start,
    targetEnd: slot.start + state.duration,
    slots: nextSlots,
  };
}

export function isKeyboardMoveUnchanged(state: KeyboardMoveState): boolean {
  return state.targetDay === state.originDay && state.targetStart === state.originStart;
}

// ---------------------------------------------------------------------------
// 4. Input/dialog suppression, shortcut resolver & declarative catalog
// ---------------------------------------------------------------------------

export interface EditableTargetLike {
  tagName?: string;
  isContentEditable?: boolean;
  getAttribute?: (name: string) => string | null;
  closest?: (selector: string) => unknown;
}

const EDITABLE_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);
const EDITABLE_ROLES = new Set(["combobox", "textbox", "searchbox", "listbox"]);

export function isEditableTarget(target: EditableTargetLike | null | undefined): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName?.toUpperCase();
  if (tag && EDITABLE_TAGS.has(tag)) return true;
  const role = target.getAttribute?.("role")?.toLowerCase();
  if (role && EDITABLE_ROLES.has(role)) return true;
  if (typeof target.closest === "function") {
    if (target.closest("[contenteditable='true'], [contenteditable='']")) return true;
  }
  return false;
}

export interface WorkbenchShortcutInput {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

export interface WorkbenchShortcutContext {
  view: "day" | "week";
  canManageRoutine: boolean;
  singleKeyEnabled: boolean;
  isEditable: boolean;
  hasOpenModal: boolean;
  shortcutsOpen: boolean;
  hasKeyboardMove: boolean;
  selectionMode: boolean;
  selectedBulkCount: number;
  hasDockedPanel: boolean;
  hasFitGroup: boolean;
  hasUndo: boolean;
  isPending: boolean;
  /** The focus is on a button or link outside the grid. */
  onOtherControl?: boolean;
}

/** Is the focus on a button or link that is not part of a routine grid? */
export function isOtherControl(target: EditableTargetLike | null | undefined): boolean {
  if (!target || typeof target.closest !== "function") return false;
  return !!target.closest("button, a[href], summary") && !target.closest("[data-grid-region]");
}

export type WorkbenchCommand =
  | { type: "move_step_slot"; delta: -1 | 1 }
  | { type: "move_step_day"; delta: -1 | 1 }
  | { type: "move_commit" }
  | { type: "move_cancel" }
  | { type: "dismiss_shortcuts" }
  | { type: "dismiss_panel" }
  | { type: "dismiss_selection" }
  | { type: "dismiss_fit" }
  | { type: "focus_find" }
  | { type: "step_day"; delta: -1 | 1 }
  | { type: "switch_rows"; mode: BuilderRowMode }
  | { type: "toggle_warnings" }
  | { type: "focus_attention" }
  | { type: "toggle_shortcuts" }
  | { type: "toggle_selection_mode" }
  | { type: "open_move_selected" }
  | { type: "open_copy" }
  | { type: "undo" };

export function resolveWorkbenchShortcut(
  input: WorkbenchShortcutInput,
  ctx: WorkbenchShortcutContext,
): WorkbenchCommand | null {
  if (ctx.view !== "day") return null;

  // Never intercept browser navigation (Alt+ArrowLeft/Right) or other Alt combos.
  if (input.altKey) return null;

  // Esc layered dismiss (always active even when single-key shortcuts are off,
  // unless another native modal dialog such as BulkRoutineDialog/ConfirmDialog owns it).
  if (input.key === "Escape" && !input.ctrlKey && !input.metaKey) {
    if (ctx.shortcutsOpen) return { type: "dismiss_shortcuts" };
    if (ctx.hasOpenModal) return null;
    if (ctx.hasKeyboardMove) return { type: "move_cancel" };
    if (ctx.hasDockedPanel) return { type: "dismiss_panel" };
    if (ctx.selectionMode) return { type: "dismiss_selection" };
    if (ctx.hasFitGroup) return { type: "dismiss_fit" };
    return null;
  }

  // While any native modal dialog is open (including Shortcuts dialog), global shortcuts pause.
  if (ctx.hasOpenModal || ctx.shortcutsOpen) return null;

  // Active Keyboard Move mode takes priority over toolbar shortcuts while outside inputs.
  if (ctx.hasKeyboardMove) {
    if (ctx.isEditable || input.ctrlKey || input.metaKey) return null;
    if (input.key === "ArrowLeft") return { type: "move_step_slot", delta: -1 };
    if (input.key === "ArrowRight") return { type: "move_step_slot", delta: 1 };
    if (input.key === "[") return { type: "move_step_day", delta: -1 };
    if (input.key === "]") return { type: "move_step_day", delta: 1 };
    // On a button or link outside the grid, such as Cancel, these keys press that control (AUDIT-02 B3).
    if (input.key === "Enter" || input.key === " ") return ctx.onOtherControl ? null : { type: "move_commit" };
    return null;
  }

  // Ctrl+Z / Cmd+Z Undo (coordinator-only, outside editable controls, when Undo is available).
  if ((input.ctrlKey || input.metaKey) && !input.shiftKey && input.key.toLowerCase() === "z") {
    if (ctx.isEditable || !ctx.canManageRoutine || !ctx.hasUndo || ctx.isPending) return null;
    return { type: "undo" };
  }

  // No other Ctrl/Meta shortcuts are intercepted.
  if (input.ctrlKey || input.metaKey) return null;

  // Single-character shortcuts respect input suppression and the WCAG 2.1.4 user toggle.
  if (ctx.isEditable || !ctx.singleKeyEnabled) return null;

  if (input.key === "?" || (input.key === "/" && input.shiftKey)) {
    return { type: "toggle_shortcuts" };
  }
  if (input.key === "/" && !input.shiftKey) {
    return { type: "focus_find" };
  }
  if (input.key === "[") return { type: "step_day", delta: -1 };
  if (input.key === "]") return { type: "step_day", delta: 1 };
  if (input.key === "1") return { type: "switch_rows", mode: "batches" };
  if (input.key === "2") return { type: "switch_rows", mode: "teachers" };
  if (input.key === "3") return { type: "switch_rows", mode: "rooms" };

  const lower = input.key.toLowerCase();
  if (lower === "w") return { type: "toggle_warnings" };
  if (lower === "a") return { type: "focus_attention" };

  // Coordinator-only editing shortcuts
  if (!ctx.canManageRoutine) return null;
  if (lower === "s") return { type: "toggle_selection_mode" };
  if (lower === "c") return { type: "open_copy" };
  if (lower === "m" && ctx.selectionMode) return { type: "open_move_selected" };

  return null;
}

export interface ShortcutEntry {
  keys: string[];
  description: string;
  coordinatorOnly?: boolean;
  singleKey?: boolean;
}

export interface ShortcutGroup {
  id: string;
  title: string;
  coordinatorOnly?: boolean;
  entries: ShortcutEntry[];
}

export const WORKBENCH_SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  {
    id: "grid",
    title: "Grid navigation (desktop day grid)",
    entries: [
      { keys: ["↑", "↓", "←", "→"], description: "Move between cells, classes, conflict lanes and rows" },
      { keys: ["Home", "End"], description: "Jump to first or last item in the current row" },
      { keys: ["Ctrl", "Home / End"], description: "Jump to first or last item in the grid" },
      { keys: ["Enter", "Space"], description: "Open focused class (or add in empty slot / toggle selection)" },
    ],
  },
  {
    id: "view",
    title: "View & jump",
    entries: [
      { keys: ["/"], description: "Focus Find search (Esc clears or returns to grid)", singleKey: true },
      { keys: ["[", "]"], description: "Previous or next teaching day", singleKey: true },
      { keys: ["1", "2", "3"], description: "Switch to Batches, Teachers or Rooms rows", singleKey: true },
      { keys: ["W"], description: "Toggle Show warnings", singleKey: true },
      { keys: ["A"], description: "Open or focus Needs attention", singleKey: true },
      { keys: ["?"], description: "Open or close Keyboard shortcuts", singleKey: true },
      { keys: ["Esc"], description: "Close dialog, cancel move, close panel or exit selection" },
    ],
  },
  {
    id: "edit",
    title: "Editing & bulk actions",
    coordinatorOnly: true,
    entries: [
      { keys: ["M"], description: "Move focused class on the grid (←/→ slot, [/] day, Enter confirm) or Move selected", coordinatorOnly: true, singleKey: true },
      { keys: ["S"], description: "Toggle Select to move mode", coordinatorOnly: true, singleKey: true },
      { keys: ["C"], description: "Open Copy classes dialog", coordinatorOnly: true, singleKey: true },
      { keys: ["Ctrl", "Z"], description: "Undo the last saved change (Cmd+Z on macOS)", coordinatorOnly: true },
    ],
  },
];

export function visibleShortcutGroups(canManageRoutine: boolean): ShortcutGroup[] {
  return WORKBENCH_SHORTCUT_GROUPS
    .filter((group) => !group.coordinatorOnly || canManageRoutine)
    .map((group) => ({
      ...group,
      entries: group.entries.filter((entry) => !entry.coordinatorOnly || canManageRoutine),
    }));
}
