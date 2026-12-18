import { db } from "@/db";
import { auditEvents } from "@/db/schema";
import { requireActor } from ".";
import type { Actor } from "./policy";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

interface AuditResult<T> {
  result: T;
  entityId: number | null;
  before?: unknown;
  after?: unknown;
  detail?: unknown;
  audit?: boolean;
}

/**
 * Keep the domain change and its named audit record in one database commit.
 * Callers that already authorized an actor via `actionActor` pass it as
 * `authorizedActor` to eliminate the double-lookup window (SAFE-01 F-04).
 */
export async function auditedChange<T>(
  action: string,
  entity: string,
  change: (tx: Transaction, actor: Actor) => Promise<AuditResult<T>>,
  authorizedActor?: Actor,
): Promise<T> {
  const actor = authorizedActor ?? await requireActor();
  return db.transaction(async (tx) => {
    const event = await change(tx, actor);
    if (event.audit === false) return event.result;
    await tx.insert(auditEvents).values({
      actor: actor.displayName,
      actorUserId: actor.id,
      actorDisplayName: actor.displayName,
      actorKind: "user",
      action,
      entity,
      entityId: event.entityId,
      before: event.before ?? null,
      after: event.after ?? null,
      detail: event.detail ?? null,
    });
    return event.result;
  });
}
