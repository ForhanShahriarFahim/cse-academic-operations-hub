/** CON-01: read and save the routine's contacts of the active term. Server only. */
import { createHash } from "node:crypto";
import { and, asc, desc, eq, ne } from "drizzle-orm";
import { db } from "@/db";
import { academicTerms, batches, batchTermPlacements, classRepresentatives, departmentContacts } from "@/db/schema";
import { invalid, stale, succeeded, type ActionResult } from "./action-result";
import { auditedChange } from "./auth/audit";
import type { Actor } from "./auth/policy";
import { loadOpenRequest } from "./publication-review-store";
import { byPrintOrder, parseContacts, withoutNumber, type ContactBatch, type ContactRows, type QueryContactRow, type RepresentativeRow } from "./routine-contacts";
import { lockPublication } from "./routine-publication";
import { captureActiveContext, cohortRead } from "./term-context";

const ROUTINE_QUERY = "routine_query";
const CHANGED = "Someone else changed these contacts, or the batches they belong to, after you opened this page. Nothing was saved. What you typed is still here.";

/** The entries of one term as they are stored. Rows without a name are the import's "Not listed". */
async function stored(termId: number) {
  const representatives = await db.select().from(classRepresentatives).where(eq(classRepresentatives.termId, termId)).orderBy(asc(classRepresentatives.batchId));
  const contacts = await db.select().from(departmentContacts).where(and(eq(departmentContacts.termId, termId), eq(departmentContacts.purpose, ROUTINE_QUERY)))
    .orderBy(asc(departmentContacts.sortOrder), asc(departmentContacts.id));
  return { representatives, contacts };
}
type Stored = Awaited<ReturnType<typeof stored>>;

async function termBatches(termId: number): Promise<ContactBatch[]> {
  const rows = await db.select({ id: batches.id, stream: batches.stream, label: batches.label }).from(batchTermPlacements)
    .innerJoin(batches, eq(batches.id, batchTermPlacements.batchId)).where(eq(batchTermPlacements.termId, termId));
  return rows.map((row) => ({ ...row, stream: row.stream as ContactBatch["stream"] })).sort(byPrintOrder);
}

function rowsOf(termBatchList: readonly ContactBatch[], entries: Stored): ContactRows {
  const byBatch = new Map(entries.representatives.filter((row) => row.isActive).map((row) => [row.batchId, row]));
  return {
    representatives: termBatchList.map(({ id }) => {
      const row = byBatch.get(id), phone = row?.phone ?? "";
      return { batchId: id, fullName: row?.fullName ?? "", phone, publishPhone: !!phone && !!row?.publishPhone };
    }),
    contacts: entries.contacts.map(({ id, fullName, designation, phone, publishPhone }) => ({ id, fullName, designation, phone, publishPhone })),
  };
}

const fingerprintOf = (termId: number, termBatchList: readonly ContactBatch[], entries: Stored) =>
  createHash("sha256").update(JSON.stringify([termId, termBatchList.map((batch) => batch.id), entries.representatives, entries.contacts])).digest("hex");

/** The latest earlier term that has contacts, reduced to the batches of this term. */
async function earlierContacts(activeTermId: number, termBatchList: readonly ContactBatch[]): Promise<{ termName: string; rows: ContactRows } | null> {
  const terms = await db.select({ id: academicTerms.id, name: academicTerms.name }).from(academicTerms)
    .where(and(ne(academicTerms.id, activeTermId), eq(academicTerms.status, "completed"))).orderBy(desc(academicTerms.startDate), desc(academicTerms.id));
  for (const term of terms) {
    const entries = await stored(term.id);
    if (!entries.contacts.length && !entries.representatives.some((row) => row.isActive && row.fullName)) continue;
    const { representatives, contacts } = rowsOf(termBatchList, entries);
    return { termName: term.name, rows: { representatives: representatives.filter((row) => row.fullName), contacts } };
  }
  return null;
}

/** The caller has checked that this person may edit the routine and see private numbers. */
export async function getRoutineContactsPage() {
  return cohortRead(async () => {
    const { term, writeContext } = await captureActiveContext();
    const termBatchList = await termBatches(term.id), entries = await stored(term.id);
    return {
      writeContext, term: { id: term.id, name: term.name }, batches: termBatchList, rows: rowsOf(termBatchList, entries),
      fingerprint: fingerprintOf(term.id, termBatchList, entries), earlier: await earlierContacts(term.id, termBatchList), openRequest: !!await loadOpenRequest(term.id),
    };
  });
}

/** Runs inside the active-term transaction, so all entries and their history are saved together or not at all. */
export async function saveContacts(actor: Actor, input: unknown): Promise<ActionResult> {
  const parsed = parseContacts(input);
  if (!parsed) return invalid("These contacts could not be read. Reload the page.");
  if ("errors" in parsed) return invalid("Nothing was saved. Correct the marked fields.", parsed.errors);
  const { term } = await captureActiveContext();
  // One writer at a time, and never between a submission's check and its save.
  await lockPublication(term.id);
  const termBatchList = await termBatches(term.id), entries = await stored(term.id), before = rowsOf(termBatchList, entries);
  const sameBatches = parsed.rows.representatives.length === termBatchList.length && termBatchList.every((batch) => parsed.rows.representatives.some((row) => row.batchId === batch.id));
  const known = new Map(before.contacts.map((row, position) => [row.id, { row, position }]));
  if ((input as { fingerprint?: unknown }).fingerprint !== fingerprintOf(term.id, termBatchList, entries) || !sameBatches || parsed.rows.contacts.some((row) => row.id !== null && !known.has(row.id))) return stale(CHANGED);

  let changes = 0;
  const batchName = new Map(termBatchList.map((batch) => [batch.id, `${batch.stream}-${batch.label}`]));
  for (const next of parsed.rows.representatives) {
    const old = before.representatives.find((row) => row.batchId === next.batchId)!;
    if (old.fullName === next.fullName && old.phone === next.phone && old.publishPhone === next.publishPhone) continue;
    changes += 1;
    await saveRepresentative(actor, term.id, entries.representatives.find((row) => row.batchId === next.batchId)?.id ?? null, old, next, batchName.get(next.batchId)!);
  }
  for (const { row } of known.values()) if (!parsed.rows.contacts.some((next) => next.id === row.id)) {
    changes += 1;
    await auditedChange("routine_contact.remove", "department_contact", async (tx) => {
      await tx.delete(departmentContacts).where(eq(departmentContacts.id, row.id!));
      return { result: null, entityId: row.id, before: withoutNumber(row), detail: { termId: term.id } };
    }, actor);
  }
  for (const [position, next] of parsed.rows.contacts.entries()) {
    const old = next.id === null ? null : known.get(next.id)!;
    if (old && old.position === position && old.row.fullName === next.fullName && old.row.designation === next.designation && old.row.phone === next.phone && old.row.publishPhone === next.publishPhone) continue;
    changes += 1;
    await saveQueryContact(actor, term.id, old, next, position);
  }
  if (!changes) return succeeded("Nothing changed.");
  const named = parsed.rows.representatives.filter((row) => row.fullName).length;
  return succeeded(`Contacts saved. ${named} of ${termBatchList.length} batches have a representative.`);
}

async function saveRepresentative(actor: Actor, termId: number, id: number | null, old: RepresentativeRow, next: RepresentativeRow, batch: string) {
  const command = !next.fullName ? "remove" : old.fullName ? "change" : "add";
  await auditedChange(`routine_contact.${command}`, "class_representative", async (tx) => {
    const values = { fullName: next.fullName, phone: next.phone || null, publishPhone: next.publishPhone, isActive: true };
    let entityId = id;
    if (command === "remove") await tx.delete(classRepresentatives).where(eq(classRepresentatives.id, id!));
    else if (id !== null) await tx.update(classRepresentatives).set(values).where(eq(classRepresentatives.id, id));
    else entityId = (await tx.insert(classRepresentatives).values({ termId, batchId: next.batchId, ...values }).returning({ id: classRepresentatives.id }))[0].id;
    return { result: null, entityId, before: command === "add" ? null : withoutNumber(old), after: command === "remove" ? null : withoutNumber(next), detail: { termId, batch, phoneChanged: old.phone !== next.phone } };
  }, actor);
}

async function saveQueryContact(actor: Actor, termId: number, old: { row: QueryContactRow; position: number } | null, next: QueryContactRow, sortOrder: number) {
  await auditedChange(old ? "routine_contact.change" : "routine_contact.add", "department_contact", async (tx) => {
    const values = { fullName: next.fullName, designation: next.designation, phone: next.phone, publishPhone: next.publishPhone, sortOrder };
    let entityId = next.id;
    if (entityId !== null) await tx.update(departmentContacts).set(values).where(eq(departmentContacts.id, entityId));
    else entityId = (await tx.insert(departmentContacts).values({ termId, purpose: ROUTINE_QUERY, ...values }).returning({ id: departmentContacts.id }))[0].id;
    const place = (row: QueryContactRow, position: number) => ({ ...withoutNumber(row), id: entityId, position: position + 1 });
    return { result: null, entityId, before: old && place(old.row, old.position), after: place(next, sortOrder), detail: { termId, phoneChanged: old?.row.phone !== next.phone } };
  }, actor);
}
