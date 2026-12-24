/**
 * Pure domain tests for RB-02D (#33 L5): arrow-key grid navigation,
 * inline Keyboard Move state transitions, and shortcut suppression/gating.
 */
import assert from "node:assert/strict";
import {
  isEditableTarget,
  isOtherControl,
  isKeyboardMoveUnchanged,
  navigateBatchGrid,
  navigateResourceGrid,
  resolveActiveBatchKey,
  resolveActiveResourceKey,
  resolveWorkbenchShortcut,
  sortResourceRowItems,
  startKeyboardMove,
  stepKeyboardMoveDay,
  stepKeyboardMoveSlot,
  visibleShortcutGroups,
  type BatchNavItem,
  type ResourceNavItem,
  type WorkbenchShortcutContext,
} from "../src/lib/routine-keyboard";
import { legacyTimeGrid } from "../src/lib/time-grid-legacy";

// ---------------------------------------------------------------------------
// 1. Batches grid 2D navigation
// ---------------------------------------------------------------------------
{
  // Row 0: col 0 (single), col 1..2 (2-period lab span), col 3 (add)
  // Row 1: skipped (unplanned batch has 0 buttons)
  // Row 2: col 0 (2 stacked clash cards), col 2 (class, sparse read-only gap at col 1), col 3 (class)
  const items: BatchNavItem[] = [
    { key: "c:10:1", rowIndex: 0, batchId: 10, slotFirst: 0, slotLast: 0, stackIndex: 0, kind: "class", meetingId: 1 },
    { key: "c:10:2", rowIndex: 0, batchId: 10, slotFirst: 1, slotLast: 2, stackIndex: 0, kind: "class", meetingId: 2 },
    { key: "a:10:780", rowIndex: 0, batchId: 10, slotFirst: 3, slotLast: 3, stackIndex: 0, kind: "add", slotStart: 780 },
    { key: "c:20:3", rowIndex: 2, batchId: 20, slotFirst: 0, slotLast: 0, stackIndex: 0, kind: "class", meetingId: 3 },
    { key: "c:20:4", rowIndex: 2, batchId: 20, slotFirst: 0, slotLast: 0, stackIndex: 1, kind: "class", meetingId: 4 },
    { key: "c:20:5", rowIndex: 2, batchId: 20, slotFirst: 2, slotLast: 2, stackIndex: 0, kind: "class", meetingId: 5 },
    { key: "c:20:6", rowIndex: 2, batchId: 20, slotFirst: 3, slotLast: 3, stackIndex: 0, kind: "class", meetingId: 6 },
  ];

  // Horizontal movement & clamping
  assert.deepEqual(navigateBatchGrid(items, "c:10:1", "ArrowRight"), { nextKey: "c:10:2", preferredSlot: 1 });
  assert.deepEqual(navigateBatchGrid(items, "c:10:2", "ArrowRight"), { nextKey: "a:10:780", preferredSlot: 3 });
  assert.deepEqual(navigateBatchGrid(items, "a:10:780", "ArrowRight"), { nextKey: "a:10:780", preferredSlot: 3 });
  assert.deepEqual(navigateBatchGrid(items, "c:10:1", "ArrowLeft"), { nextKey: "c:10:1", preferredSlot: 0 });
  assert.deepEqual(navigateBatchGrid(items, "a:10:780", "ArrowLeft"), { nextKey: "c:10:2", preferredSlot: 1 });

  // Vertical movement skips unplanned row 1 and lands on top card of stacked cell
  assert.deepEqual(navigateBatchGrid(items, "c:10:1", "ArrowDown"), { nextKey: "c:20:3", preferredSlot: 0 });
  // Inside stacked clash cell: ArrowDown moves to stackIndex 1 before leaving the row
  assert.deepEqual(navigateBatchGrid(items, "c:20:3", "ArrowDown", { preferredSlot: 0 }), { nextKey: "c:20:4", preferredSlot: 0 });
  // Clamping at bottom row
  assert.deepEqual(navigateBatchGrid(items, "c:20:4", "ArrowDown", { preferredSlot: 0 }), { nextKey: "c:20:4", preferredSlot: 0 });
  // ArrowUp inside stacked cell moves back to stackIndex 0, then back to row 0
  assert.deepEqual(navigateBatchGrid(items, "c:20:4", "ArrowUp", { preferredSlot: 0 }), { nextKey: "c:20:3", preferredSlot: 0 });
  assert.deepEqual(navigateBatchGrid(items, "c:20:3", "ArrowUp", { preferredSlot: 0 }), { nextKey: "c:10:1", preferredSlot: 0 });

  // Column affinity across colSpan and sparse read-only row:
  // From row 2 col 2 (preferredSlot=2), ArrowUp hits row 0's colSpan [1..2], preserving preferredSlot=2!
  const upToSpan = navigateBatchGrid(items, "c:20:5", "ArrowUp", { preferredSlot: 2 });
  assert.deepEqual(upToSpan, { nextKey: "c:10:2", preferredSlot: 2 });
  // Going back Down with preferredSlot=2 lands directly back on col 2 (not col 0)!
  assert.deepEqual(navigateBatchGrid(items, upToSpan!.nextKey, "ArrowDown", { preferredSlot: upToSpan!.preferredSlot }), {
    nextKey: "c:20:5",
    preferredSlot: 2,
  });

  // Home / End and Ctrl+Home / Ctrl+End
  assert.deepEqual(navigateBatchGrid(items, "c:20:5", "Home"), { nextKey: "c:20:3", preferredSlot: 0 });
  assert.deepEqual(navigateBatchGrid(items, "c:20:3", "End"), { nextKey: "c:20:6", preferredSlot: 3 });
  assert.deepEqual(navigateBatchGrid(items, "c:20:5", "Home", { ctrlOrMeta: true }), { nextKey: "c:10:1", preferredSlot: 0 });
  assert.deepEqual(navigateBatchGrid(items, "c:10:1", "End", { ctrlOrMeta: true }), { nextKey: "c:20:6", preferredSlot: 3 });

  // Non-navigation key returns null
  assert.equal(navigateBatchGrid(items, "c:10:1", "Enter"), null);

  // resolveActiveBatchKey fallback when active item disappears (e.g. selection mode hides add button)
  assert.equal(resolveActiveBatchKey(items, "c:20:5"), "c:20:5");
  assert.equal(
    resolveActiveBatchKey(items.filter((i) => i.kind === "class"), "a:10:780", { rowIndex: 0, slotFirst: 3 }),
    "c:10:2",
  );
  assert.equal(resolveActiveBatchKey([], "c:10:1"), null);
}

// ---------------------------------------------------------------------------
// 2. Resource timeline navigation (Teachers / Rooms)
// ---------------------------------------------------------------------------
{
  // Row 0 (FSF): 9:00-10:00 lane 0 (meeting), 9:00-10:00 lane 1 (clash OD), 10:00-11:00 lane 0 (gap), 11:00-12:00 lane 0 (meeting)
  // Row 1 (MHR): 9:00-10:00 lane 0 (gap), 11:00-12:30 lane 0 (meeting)
  const raw: ResourceNavItem[] = [
    { key: "m:1:102", rowIndex: 0, rowId: 1, start: 660, end: 720, lane: 0, kind: "meeting", meetingId: 102 },
    { key: "g:1:600", rowIndex: 0, rowId: 1, start: 600, end: 660, lane: 0, kind: "gap" },
    { key: "e:1:9", rowIndex: 0, rowId: 1, start: 540, end: 600, lane: 1, kind: "external" },
    { key: "m:1:101", rowIndex: 0, rowId: 1, start: 540, end: 600, lane: 0, kind: "meeting", meetingId: 101 },
    { key: "g:2:540", rowIndex: 1, rowId: 2, start: 540, end: 600, lane: 0, kind: "gap" },
    { key: "m:2:201", rowIndex: 1, rowId: 2, start: 660, end: 750, lane: 0, kind: "meeting", meetingId: 201 },
  ];
  const row0 = sortResourceRowItems(raw.filter((r) => r.rowIndex === 0));
  const row1 = sortResourceRowItems(raw.filter((r) => r.rowIndex === 1));
  const items = [...row0, ...row1];

  assert.deepEqual(row0.map((x) => x.key), ["m:1:101", "e:1:9", "g:1:600", "m:1:102"]);

  // ArrowDown on overlapping conflict lanes steps to lane 1 first, then row 1 nearest midpoint (570 -> g:2:540)
  assert.deepEqual(navigateResourceGrid(items, "m:1:101", "ArrowDown"), { nextKey: "e:1:9", preferredMinute: 570 });
  assert.deepEqual(navigateResourceGrid(items, "e:1:9", "ArrowDown", { preferredMinute: 570 }), { nextKey: "g:2:540", preferredMinute: 570 });
  // ArrowUp from row 1 lands on overlapping lane in row 0
  assert.deepEqual(navigateResourceGrid(items, "g:2:540", "ArrowUp", { preferredMinute: 570 }), { nextKey: "e:1:9", preferredMinute: 570 });
  assert.deepEqual(navigateResourceGrid(items, "e:1:9", "ArrowUp", { preferredMinute: 570 }), { nextKey: "m:1:101", preferredMinute: 570 });

  // Vertical time-midpoint affinity: from m:1:102 (midpoint 690) -> m:2:201 (midpoint 705, closer than g:2:540 midpoint 570)
  assert.deepEqual(navigateResourceGrid(items, "m:1:102", "ArrowDown"), { nextKey: "m:2:201", preferredMinute: 690 });

  // Chronological ArrowRight / ArrowLeft and Home / End / Ctrl+Home / Ctrl+End
  assert.deepEqual(navigateResourceGrid(items, "m:1:101", "ArrowRight"), { nextKey: "e:1:9", preferredMinute: 570 });
  assert.deepEqual(navigateResourceGrid(items, "m:1:101", "ArrowLeft"), { nextKey: "m:1:101", preferredMinute: 570 });
  assert.deepEqual(navigateResourceGrid(items, "m:1:102", "Home"), { nextKey: "m:1:101", preferredMinute: 570 });
  assert.deepEqual(navigateResourceGrid(items, "m:1:101", "End"), { nextKey: "m:1:102", preferredMinute: 690 });
  assert.deepEqual(navigateResourceGrid(items, "m:2:201", "Home", { ctrlOrMeta: true }), { nextKey: "m:1:101", preferredMinute: 570 });
  assert.deepEqual(navigateResourceGrid(items, "m:1:101", "End", { ctrlOrMeta: true }), { nextKey: "m:2:201", preferredMinute: 705 });

  // Fallback resolution preserves nearest row/time item
  assert.equal(resolveActiveResourceKey(items.filter((i) => i.kind !== "gap"), "g:2:540", { rowIndex: 1, minute: 570 }), "m:2:201");
}

// ---------------------------------------------------------------------------
// 3. Inline Keyboard Move state machine (M on Batches grid)
// ---------------------------------------------------------------------------
{
  const grid = legacyTimeGrid([]);
  const hscMeeting = {
    id: 42,
    dayOfWeek: 0, // Saturday (HSC: 4 periods starting 9:30, 75-min each)
    startMinutes: 570, // 9:30 AM
    endMinutes: 645, // 10:45 AM
    audiences: [{ batchId: 10, batchLabel: "27A", stream: "HSC" as const, semester: 1, studentCount: 40, countStatus: "verified" as const }],
  };

  const state0 = startKeyboardMove(hscMeeting, 10, grid);
  assert.ok(state0, "startKeyboardMove should initialize on Saturday");
  assert.equal(state0.targetDay, 0);
  assert.equal(state0.targetSlotIndex, 0);
  assert.equal(isKeyboardMoveUnchanged(state0), true);

  // Clamp at slot 0 going left
  assert.equal(stepKeyboardMoveSlot(state0, -1).targetSlotIndex, 0);

  // Step right to slot 1 (10:45 AM - 12:00 PM)
  const state1 = stepKeyboardMoveSlot(state0, 1);
  assert.equal(state1.targetSlotIndex, 1);
  assert.equal(state1.targetStart, 645);
  assert.equal(state1.targetEnd, 720);
  assert.equal(isKeyboardMoveUnchanged(state1), false);

  // Step day right from Saturday (0) -> Sunday (1): preserves period index 1 (Sun period 2 starts 10:00 AM = 600)
  const stateSun = stepKeyboardMoveDay(state1, hscMeeting, grid, 1);
  assert.equal(stateSun.targetDay, 1);
  assert.equal(stateSun.targetSlotIndex, 1);
  assert.equal(stateSun.targetStart, 600);
  assert.equal(stateSun.targetEnd, 675);

  // Step to Tuesday (3) slot 4 (5th period) then back to Monday (2, only 4 periods): clamps cleanly to index 3
  const stateTue = stepKeyboardMoveDay(stepKeyboardMoveDay(stateSun, hscMeeting, grid, 1), hscMeeting, grid, 1);
  assert.equal(stateTue.targetDay, 3);
  const tueLast = stepKeyboardMoveSlot(stepKeyboardMoveSlot(stepKeyboardMoveSlot(stateTue, 1), 1), 1);
  assert.equal(tueLast.targetSlotIndex, 4);
  const backMon = stepKeyboardMoveDay(tueLast, hscMeeting, grid, -1);
  assert.equal(backMon.targetDay, 2);
  assert.equal(backMon.targetSlotIndex, 3);

  // Clamp at first/last available day
  assert.equal(stepKeyboardMoveDay(state0, hscMeeting, grid, -1).targetDay, 0);
}

// ---------------------------------------------------------------------------
// 4. Input/dialog suppression, WCAG 2.1.4 toggle & role isolation
// ---------------------------------------------------------------------------
{
  assert.equal(isEditableTarget({ tagName: "INPUT" }), true);
  assert.equal(isEditableTarget({ tagName: "textarea" }), true);
  assert.equal(isEditableTarget({ tagName: "SELECT" }), true);
  assert.equal(isEditableTarget({ tagName: "DIV", isContentEditable: true }), true);
  assert.equal(isEditableTarget({ tagName: "DIV", getAttribute: (n) => (n === "role" ? "combobox" : null) }), true);
  assert.equal(isEditableTarget({ tagName: "BUTTON", getAttribute: () => null }), false);

  const baseCtx: WorkbenchShortcutContext = {
    view: "day",
    canManageRoutine: true,
    singleKeyEnabled: true,
    isEditable: false,
    hasOpenModal: false,
    shortcutsOpen: false,
    hasKeyboardMove: false,
    selectionMode: false,
    selectedBulkCount: 0,
    hasDockedPanel: false,
    hasFitGroup: false,
    hasUndo: true,
    isPending: false,
  };
  const key = (k: string, mods: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }> = {}) => ({
    key: k,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...mods,
  });

  // View & coordinator shortcuts work in normal day view
  assert.deepEqual(resolveWorkbenchShortcut(key("/"), baseCtx), { type: "focus_find" });
  assert.deepEqual(resolveWorkbenchShortcut(key("?", { shiftKey: true }), baseCtx), { type: "toggle_shortcuts" });
  assert.deepEqual(resolveWorkbenchShortcut(key("["), baseCtx), { type: "step_day", delta: -1 });
  assert.deepEqual(resolveWorkbenchShortcut(key("]"), baseCtx), { type: "step_day", delta: 1 });
  assert.deepEqual(resolveWorkbenchShortcut(key("1"), baseCtx), { type: "switch_rows", mode: "batches" });
  assert.deepEqual(resolveWorkbenchShortcut(key("2"), baseCtx), { type: "switch_rows", mode: "teachers" });
  assert.deepEqual(resolveWorkbenchShortcut(key("3"), baseCtx), { type: "switch_rows", mode: "rooms" });
  assert.deepEqual(resolveWorkbenchShortcut(key("w"), baseCtx), { type: "toggle_warnings" });
  assert.deepEqual(resolveWorkbenchShortcut(key("a"), baseCtx), { type: "focus_attention" });
  assert.deepEqual(resolveWorkbenchShortcut(key("s"), baseCtx), { type: "toggle_selection_mode" });
  assert.deepEqual(resolveWorkbenchShortcut(key("c"), baseCtx), { type: "open_copy" });
  assert.deepEqual(resolveWorkbenchShortcut(key("m"), { ...baseCtx, selectionMode: true, selectedBulkCount: 2 }), {
    type: "open_move_selected",
  });
  assert.deepEqual(resolveWorkbenchShortcut(key("z", { ctrlKey: true }), baseCtx), { type: "undo" });
  assert.deepEqual(resolveWorkbenchShortcut(key("z", { metaKey: true }), baseCtx), { type: "undo" });

  // Never intercept Alt+Arrow browser navigation or Week view
  assert.equal(resolveWorkbenchShortcut(key("ArrowLeft", { altKey: true }), baseCtx), null);
  assert.equal(resolveWorkbenchShortcut(key("ArrowRight", { altKey: true }), baseCtx), null);
  assert.equal(resolveWorkbenchShortcut(key("/"), { ...baseCtx, view: "week" }), null);

  // Editable target suppresses all single-key shortcuts and Ctrl+Z (preserving native text undo)
  assert.equal(resolveWorkbenchShortcut(key("/"), { ...baseCtx, isEditable: true }), null);
  assert.equal(resolveWorkbenchShortcut(key("c"), { ...baseCtx, isEditable: true }), null);
  assert.equal(resolveWorkbenchShortcut(key("z", { ctrlKey: true }), { ...baseCtx, isEditable: true }), null);
  // Esc still dismisses docked panel even from an editable input inside <aside>
  assert.deepEqual(resolveWorkbenchShortcut(key("Escape"), { ...baseCtx, isEditable: true, hasDockedPanel: true }), {
    type: "dismiss_panel",
  });

  // Open native modal dialog suppresses everything (modal handles its own Esc)
  assert.equal(resolveWorkbenchShortcut(key("Escape"), { ...baseCtx, hasOpenModal: true, hasDockedPanel: true }), null);
  assert.equal(resolveWorkbenchShortcut(key("c"), { ...baseCtx, hasOpenModal: true }), null);

  // WCAG 2.1.4 single-key toggle OFF suppresses single-key shortcuts, keeps Esc & Ctrl+Z active
  const noSingleKey = { ...baseCtx, singleKeyEnabled: false };
  assert.equal(resolveWorkbenchShortcut(key("/"), noSingleKey), null);
  assert.equal(resolveWorkbenchShortcut(key("1"), noSingleKey), null);
  assert.equal(resolveWorkbenchShortcut(key("c"), noSingleKey), null);
  assert.equal(resolveWorkbenchShortcut(key("?", { shiftKey: true }), noSingleKey), null);
  assert.deepEqual(resolveWorkbenchShortcut(key("z", { ctrlKey: true }), noSingleKey), { type: "undo" });
  assert.deepEqual(resolveWorkbenchShortcut(key("Escape"), { ...noSingleKey, selectionMode: true }), {
    type: "dismiss_selection",
  });

  // Layered Escape priority: shortcuts -> keyboardMove -> dockedPanel -> selection -> fit
  assert.deepEqual(
    resolveWorkbenchShortcut(key("Escape"), {
      ...baseCtx,
      shortcutsOpen: true,
      hasKeyboardMove: true,
      hasDockedPanel: true,
      selectionMode: true,
      hasFitGroup: true,
    }),
    { type: "dismiss_shortcuts" },
  );
  assert.deepEqual(
    resolveWorkbenchShortcut(key("Escape"), { ...baseCtx, hasKeyboardMove: true, hasDockedPanel: true }),
    { type: "move_cancel" },
  );
  assert.deepEqual(
    resolveWorkbenchShortcut(key("Escape"), { ...baseCtx, hasDockedPanel: true, selectionMode: true }),
    { type: "dismiss_panel" },
  );
  assert.deepEqual(
    resolveWorkbenchShortcut(key("Escape"), { ...baseCtx, selectionMode: true, hasFitGroup: true }),
    { type: "dismiss_selection" },
  );
  assert.deepEqual(
    resolveWorkbenchShortcut(key("Escape"), { ...baseCtx, hasFitGroup: true }),
    { type: "dismiss_fit" },
  );

  // Active Keyboard Move intercepts arrows, [, ], Enter, Space
  const moveCtx = { ...baseCtx, hasKeyboardMove: true };
  // AUDIT-02 B3: Enter and Space on Cancel, or any control outside the grid, press that control.
  for (const pressed of ["Enter", " "]) {
    assert.equal(resolveWorkbenchShortcut(key(pressed), { ...moveCtx, onOtherControl: true }), null, "the focused button keeps its own key");
    assert.deepEqual(resolveWorkbenchShortcut(key(pressed), { ...moveCtx, onOtherControl: false }), { type: "move_commit" });
  }
  const inside = (...selectors: string[]) => ({ closest: (query: string) => query.split(", ").some((part) => selectors.includes(part)) ? {} : null }) as never;
  assert.deepEqual([isOtherControl(inside("button")), isOtherControl(inside("button", "[data-grid-region]")), isOtherControl(inside()), isOtherControl(null)], [true, false, false, false]);
  assert.deepEqual(resolveWorkbenchShortcut(key("ArrowLeft"), moveCtx), { type: "move_step_slot", delta: -1 });
  assert.deepEqual(resolveWorkbenchShortcut(key("ArrowRight"), moveCtx), { type: "move_step_slot", delta: 1 });
  assert.deepEqual(resolveWorkbenchShortcut(key("["), moveCtx), { type: "move_step_day", delta: -1 });
  assert.deepEqual(resolveWorkbenchShortcut(key("]"), moveCtx), { type: "move_step_day", delta: 1 });
  assert.deepEqual(resolveWorkbenchShortcut(key("Enter"), moveCtx), { type: "move_commit" });
  assert.deepEqual(resolveWorkbenchShortcut(key(" "), moveCtx), { type: "move_commit" });
  assert.equal(resolveWorkbenchShortcut(key("c"), moveCtx), null);

  // Read-only viewer isolation: view shortcuts work; coordinator shortcuts return null & omitted from dialog catalog
  const viewerCtx = { ...baseCtx, canManageRoutine: false };
  assert.deepEqual(resolveWorkbenchShortcut(key("/"), viewerCtx), { type: "focus_find" });
  assert.deepEqual(resolveWorkbenchShortcut(key("2"), viewerCtx), { type: "switch_rows", mode: "teachers" });
  assert.deepEqual(resolveWorkbenchShortcut(key("w"), viewerCtx), { type: "toggle_warnings" });
  assert.equal(resolveWorkbenchShortcut(key("s"), viewerCtx), null);
  assert.equal(resolveWorkbenchShortcut(key("c"), viewerCtx), null);
  assert.equal(resolveWorkbenchShortcut(key("m"), { ...viewerCtx, selectionMode: true, selectedBulkCount: 1 }), null);
  assert.equal(resolveWorkbenchShortcut(key("z", { ctrlKey: true }), viewerCtx), null);

  assert.equal(visibleShortcutGroups(true).some((g) => g.id === "edit"), true);
  assert.equal(visibleShortcutGroups(false).some((g) => g.id === "edit"), false);
  assert.equal(
    visibleShortcutGroups(false).flatMap((g) => g.entries).some((e) => e.coordinatorOnly),
    false,
  );
}

console.log("RB-02D routine-keyboard pure domain checks passed.");
