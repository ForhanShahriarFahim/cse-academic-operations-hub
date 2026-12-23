"use server";

/** RUT-06B: place the ticked suggestions, and undo such a set of placements. */
import { revalidatePath } from "next/cache";
import { withActiveTermContext } from "./active-term";
import type { ActionResult } from "./action-result";
import { actionActor } from "./auth/action-guard";
import { SUGGESTED, undoClassSet } from "./class-set-store";
import { saveSuggestions, type SuggestionInput } from "./routine-suggestion-store";
import type { TermWriteContext } from "./term-context-value";

export async function placeSuggestionsAction(input: SuggestionInput, context?: TermWriteContext): Promise<ActionResult> {
  return withActiveTermContext(async () => {
    const actor = await actionActor("run_auto_schedule");
    if ("ok" in actor) return actor;
    const result = await saveSuggestions(actor, input);
    if (result.ok) revalidatePath("/", "layout");
    return result;
  }, context);
}

export async function undoSuggestionsAction(setId: number, context?: TermWriteContext): Promise<ActionResult> {
  return withActiveTermContext(async () => {
    const actor = await actionActor("run_auto_schedule");
    if ("ok" in actor) return actor;
    const result = await undoClassSet(actor, setId, SUGGESTED);
    if (result.ok) revalidatePath("/", "layout");
    return result;
  }, context);
}
