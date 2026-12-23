/** RUT-06B: suggested placements for classes without a time, and saving the ones a person ticked. */
import { createHash } from "node:crypto";
import { conflicted, invalid, stale, succeeded, type ActionResult } from "./action-result";
import { db } from "@/db";
import type { Actor } from "./auth/policy";
import type { AutoScheduleGroup, AutoScheduleSuggestion } from "./auto-schedule";
import { groupReason } from "./class-group-records";
import { engineOf, insertClassSet, latestClassSet, lockForClassSet, SUGGESTED, type NewClass } from "./class-set-store";
import { analyzeSchedule } from "./conflicts";
import type { PortalData } from "./data";
import { roomAssignmentGuard } from "./room-transaction";
import { buildAutoSchedulePlan } from "./schedule-automation";
import { cohortRead } from "./term-context";

type Plan = Awaited<ReturnType<typeof buildAutoSchedulePlan>>;
/** What the person sees and approves. Warnings are left out: they never decide whether a class can be saved. */
const fingerprintOf = ({ data, plan }: Plan) => createHash("sha256").update(JSON.stringify([data.writeContext,
  plan.suggestions.map((item) => [item.key, item.dayOfWeek, item.startMinutes, item.endMinutes, item.roomId, item.teacherIds, item.offPeriod]),
  plan.skipped.map((item) => [item.teachingGroupId, item.reason, item.count])])).digest("hex");

/** Page data. The page has already required `run_auto_schedule`. */
export async function getSuggestionPage(actor: Actor) {
  return cohortRead(async () => {
    const source = await buildAutoSchedulePlan(actor);
    return {
      writeContext: source.data.writeContext, term: source.data.term, plan: source.plan, fingerprint: fingerprintOf(source),
      placed: source.data.meetings.length, hasGroups: source.groups.length > 0, last: await latestClassSet(actor, source.data.term.id, SUGGESTED),
    };
  });
}

function toClass(item: AutoScheduleSuggestion, index: number, groups: Map<number, AutoScheduleGroup>, data: PortalData): NewClass {
  const group = groups.get(item.teachingGroupId)!, room = data.rooms.find((row) => row.id === item.roomId)!;
  return {
    view: {
      ...group, id: -(index + 1), dayOfWeek: item.dayOfWeek, startMinutes: item.startMinutes, endMinutes: item.endMinutes,
      isException: false, exceptionNote: null, customTimeLabel: null, highlightColor: null,
      rooms: [{ id: room.id, code: room.code, building: room.building, roomType: room.roomType, capabilities: room.capabilities, capacity: room.capacity }],
    },
    teachers: item.teacherIds.map((teacherId) => ({ teacherId, role: "instructor" })),
    rooms: [{ roomId: item.roomId, role: "primary" }],
  };
}

const CHANGED = "The classes changed since you opened this page, so the suggestions are different now. Nothing was placed. Reload them and choose again.";
export interface SuggestionInput { fingerprint: string; reason: string; keys: string[] }

/** Caller holds the shared term context and an ambient transaction, and has authorized the actor. */
export async function saveSuggestions(actor: Actor, input: SuggestionInput): Promise<ActionResult> {
  if (!input || typeof input.fingerprint !== "string" || !Array.isArray(input.keys)) return invalid("Open the suggestions again before placing classes.");
  const reason = groupReason(input.reason);
  if (!reason) return invalid("Enter a reason using 1–300 plain-text characters.", { reason: ["Enter a reason."] });
  const selected = new Set(input.keys);
  if (!selected.size || selected.size !== input.keys.length || !input.keys.every((key) => typeof key === "string")) return invalid("Tick at least one class to place.");

  let result: ActionResult | null = null;
  const roomFailure = await roomAssignmentGuard(async () => { result = await db.transaction(async (tx) => {
    // The first calculation says which rooms to lock; the second is the one that counts.
    const before = await buildAutoSchedulePlan(actor);
    if (fingerprintOf(before) !== input.fingerprint) return stale(CHANGED);
    await lockForClassSet(tx, before.plan.suggestions.filter((item) => selected.has(item.key)).map((item) => item.roomId));
    const source = await buildAutoSchedulePlan(actor);
    if (fingerprintOf(source) !== input.fingerprint) return stale(CHANGED);
    const picked = source.plan.suggestions.filter((item) => selected.has(item.key));
    if (picked.length !== selected.size) return invalid("One of the ticked classes is not a suggestion. Reload the page.");
    const groups = new Map(source.groups.map((group) => [group.teachingGroupId, group]));
    const items = picked.map((item, index) => toClass(item, index, groups, source.data));
    const issues = analyzeSchedule({ ...engineOf(source.data), meetings: [...source.data.meetings, ...items.map((item) => item.view)] }).filter((issue) => issue.severity === "blocker" && issue.meetingIds.some((id) => id < 0));
    if (issues.length) return conflicted("Nothing was placed, because some of the ticked classes clash.", issues);
    const count = await insertClassSet(tx, actor, source.data.term, SUGGESTED, items, "suggested placements", { reason });
    return succeeded(`${count} class${count === 1 ? "" : "es"} placed.`, { entityId: source.data.term.id });
  }); });
  return roomFailure ?? result!;
}
