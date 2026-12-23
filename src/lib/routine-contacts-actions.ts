"use server";

/** CON-01: save the class representatives and query contacts of the active term. */
import { revalidatePath } from "next/cache";
import type { ActionResult } from "./action-result";
import { withActiveTermContext } from "./active-term";
import { actionActor } from "./auth/action-guard";
import type { ContactRows } from "./routine-contacts";
import { saveContacts } from "./routine-contacts-store";
import type { TermWriteContext } from "./term-context-value";

export async function saveRoutineContactsAction(input: ContactRows & { fingerprint: string }, context?: TermWriteContext): Promise<ActionResult> {
  return withActiveTermContext(async () => {
    const actor = await actionActor("manage_routine");
    if ("ok" in actor) return actor;
    const result = await saveContacts(actor, input);
    if (result.ok) revalidatePath("/", "layout");
    return result;
  }, context);
}
