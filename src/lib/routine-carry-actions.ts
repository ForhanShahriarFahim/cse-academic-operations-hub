"use server";

/** RUT-06A: copy an earlier term's class times into the active term, and undo that copy. */
import { revalidatePath } from "next/cache";
import { withActiveTermContext } from "./active-term";
import type { ActionResult } from "./action-result";
import { actionActor } from "./auth/action-guard";
import { CARRIED, undoClassSet } from "./class-set-store";
import { saveCarry, type CarryInput } from "./routine-carry-store";
import type { TermWriteContext } from "./term-context-value";

export async function carryClassTimesAction(input: CarryInput, context?: TermWriteContext): Promise<ActionResult> {
  return withActiveTermContext(async () => {
    const actor = await actionActor("manage_routine");
    if ("ok" in actor) return actor;
    const result = await saveCarry(actor, input);
    if (result.ok) revalidatePath("/", "layout");
    return result;
  }, context);
}

export async function undoCarryAction(copyId: number, context?: TermWriteContext): Promise<ActionResult> {
  return withActiveTermContext(async () => {
    const actor = await actionActor("manage_routine");
    if ("ok" in actor) return actor;
    const result = await undoClassSet(actor, copyId, CARRIED);
    if (result.ok) revalidatePath("/", "layout");
    return result;
  }, context);
}
