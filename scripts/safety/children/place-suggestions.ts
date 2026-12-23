/** RUT-06B: open Suggested placements and place everything it suggests, as a person would. */
import { loadApp } from "./controlled-runtime";
import { freshTermActions } from "./fresh-term-actions";

export const SUGGESTION_EVENT = "meeting.suggest";
/** Refused by content, for callers that only test who may act or in which term. */
export const NO_SUGGESTION = { fingerprint: "none", reason: "Synthetic placements", keys: ["none"] };

export async function currentPlan() {
  const { requireActor } = loadApp<typeof import("../../../src/lib/auth")>("src/lib/auth/index.ts");
  const { getSuggestionPage } = loadApp<typeof import("../../../src/lib/routine-suggestion-store")>("src/lib/routine-suggestion-store.ts");
  return getSuggestionPage(await requireActor());
}
export async function placeAllSuggestions() {
  const { placeSuggestionsAction } = freshTermActions(loadApp<typeof import("../../../src/lib/routine-suggestion-actions")>("src/lib/routine-suggestion-actions.ts"));
  // Signed out, or no usable term: the action itself has to say so.
  const page = await currentPlan().catch(() => null);
  return placeSuggestionsAction(page?.plan.suggestions.length ? { fingerprint: page.fingerprint, reason: "Synthetic placements", keys: page.plan.suggestions.map((item) => item.key) } : NO_SUGGESTION);
}
