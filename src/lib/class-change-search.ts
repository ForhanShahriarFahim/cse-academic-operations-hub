"use server";

/**
 * RUT-05B read-only search (spec D-1–D-3, D-5): who and which rooms are free at
 * a time on a date, and suggested make-up times. Open to every internal user,
 * writes nothing, and uses the same rules as the RUT-05A save checks.
 */
import { guardAction } from "./auth/action-guard";
import { getPortalData } from "./data";
import { loadClassChangeState } from "./class-change-store";
import {
  availabilityAt, defaultLength, makeupSlots, parseClassDate, parseClock, parseLength, scheduleOn,
  LENGTH_MAX, LENGTH_MIN, type Availability, type SlotResult,
} from "./class-changes";

export type AvailabilityResult = { ok: true; found: Availability } | { ok: false; message: string };
export type SlotsResult = { ok: true; found: SlotResult; length: number } | { ok: false; message: string };

const positive = (value: unknown) => {
  const n = typeof value === "number" ? value : typeof value === "string" && /^\d{1,9}$/.test(value.trim()) ? Number(value) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

/** Free and busy teachers and rooms. `ignoreKey` is the class a substitute is being chosen for. */
export async function availabilityAction(raw: { classDate?: unknown; startTime?: unknown; endTime?: unknown; teachingGroupId?: unknown; ignoreKey?: unknown }): Promise<AvailabilityResult> {
  const denied = await guardAction("view_internal_portal");
  if (denied) return { ok: false, message: denied.message };
  const classDate = parseClassDate(raw?.classDate), start = parseClock(raw?.startTime), end = parseClock(raw?.endTime);
  if (!classDate || start == null || end == null || end <= start) return { ok: false, message: "Choose a date and a start and end time on a 5-minute step." };
  const state = await loadClassChangeState(await getPortalData());
  const ignore = typeof raw.ignoreKey === "string" && /^[rm]\d{1,9}$/.test(raw.ignoreKey) ? [raw.ignoreKey] : undefined;
  return { ok: true, found: availabilityAt(state.ctx, scheduleOn(state.ctx, classDate), state.env,
    { classDate, startMinutes: start, endMinutes: end, teachingGroupId: positive(raw.teachingGroupId), ignoreKeys: ignore }) };
}

/** Suggested make-up starts for one class group on one date. Without a length, the default length is used and returned. */
export async function makeupSlotsAction(raw: { classDate?: unknown; teachingGroupId?: unknown; length?: unknown; replacesChangeId?: unknown }): Promise<SlotsResult> {
  const denied = await guardAction("view_internal_portal");
  if (denied) return { ok: false, message: denied.message };
  const classDate = parseClassDate(raw?.classDate), groupId = positive(raw?.teachingGroupId);
  if (!classDate || !groupId) return { ok: false, message: "Choose a class group and a date." };
  const state = await loadClassChangeState(await getPortalData());
  const given = raw.length == null || raw.length === "" ? null : parseLength(raw.length);
  if (raw.length != null && raw.length !== "" && given == null) return { ok: false, message: `Enter a length of ${LENGTH_MIN}–${LENGTH_MAX} minutes on a 5-minute step.` };
  const length = given ?? defaultLength(state.ctx, groupId, positive(raw.replacesChangeId));
  return { ok: true, length, found: makeupSlots(state.ctx, scheduleOn(state.ctx, classDate), state.env, { classDate, teachingGroupId: groupId, durationMinutes: length }) };
}
