"use client";

/** CON-01: class representatives and query contacts of the active term, saved together. */
import { useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import { ArrowUp } from "lucide-react";
import { buttonClass, inputClass } from "@/components/account/styles";
import { sectionHeading, SetResult } from "@/components/class-sets/parts";
import { useTermActions } from "@/components/term-write-context";
import { Notice } from "@/components/ui";
import type { ActionResult } from "@/lib/action-result";
import { CONTACT_LIMIT, fieldKey, fillFrom, renamed, type ContactBatch, type ContactRows, type QueryContactRow, type RepresentativeRow } from "@/lib/routine-contacts";

interface Props { batches: ContactBatch[]; rows: ContactRows; fingerprint: string; earlier: { termName: string; rows: ContactRows } | null; openRequest: boolean }
const STREAMS = [["HSC", "B.Sc. in CSE (HSC)", "HSC"], ["DIPLOMA", "B.Sc. in CSE (Diploma)", "Diploma"]] as const;
const heads = "hidden text-[12px] font-semibold text-muted sm:grid sm:items-end";
const repGrid = "grid grid-cols-[2.6rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 sm:grid-cols-[2.6rem_minmax(0,1fr)_8.75rem_3.6rem]";
const contactGrid = "grid gap-x-3 gap-y-1.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_8.75rem_3.6rem_7.5rem]";
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function RoutineContactsForm(props: Props) {
  const [result, setResult] = useState<ActionResult | null>(null);
  return <>
    <SetResult result={result} reloadLabel="Reload the saved contacts" onClear={() => setResult(null)} />
    {props.openRequest && <Notice className="mb-5" title="A routine is waiting for approval or publication">If you change a contact that it prints, the routine must be submitted again.</Notice>}
    <ContactsForm key={props.fingerprint} {...props} result={result} onResult={setResult} />
  </>;
}

function ContactsForm({ batches, rows: saved, fingerprint, earlier, result, onResult }: Props & { result: ActionResult | null; onResult: (result: ActionResult | null) => void }) {
  const { saveRoutineContactsAction } = useTermActions();
  // Each query contact keeps its own key, so typing stays in place when the order changes.
  const nextKey = useRef(saved.contacts.length);
  const [representatives, setRepresentatives] = useState(saved.representatives);
  const [contacts, setContacts] = useState(() => saved.contacts.map((row, key) => ({ ...row, key })));
  const [filled, setFilled] = useState(false);
  const [pending, start] = useTransition();
  const form = useRef<HTMLFormElement>(null), addButton = useRef<HTMLButtonElement>(null);
  const errors = result?.outcome?.kind === "validation" ? result.outcome.fieldErrors : {};
  const byBatch = new Map(representatives.map((row) => [row.batchId, row]));
  const named = representatives.filter((row) => row.fullName.trim()).length;

  // After a refusal, go to the first marked field. The fields can take focus only when the save has ended.
  useEffect(() => { if (!pending && result?.outcome?.kind === "validation") form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus(); }, [pending, result]);

  const setRepresentative = (batchId: number, change: (row: RepresentativeRow) => RepresentativeRow) => setRepresentatives((list) => list.map((row) => row.batchId === batchId ? change(row) : row));
  const setContact = (key: number, change: <T extends QueryContactRow>(row: T) => T) => setContacts((list) => list.map((row) => row.key === key ? change(row) : row));

  function fill() {
    const next = fillFrom({ representatives, contacts }, earlier!.rows);
    setRepresentatives(next.representatives);
    if (next.contacts !== contacts) setContacts(next.contacts.map((row) => ({ ...row, key: nextKey.current++ })));
    setFilled(true);
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    start(async () => {
      const outcome = await saveRoutineContactsAction({ fingerprint, representatives, contacts: contacts.map(({ id, fullName, designation, phone, publishPhone }) => ({ id, fullName, designation, phone, publishPhone })) });
      onResult(outcome);
    });
  }

  /** A text field with its own label; the visible column heading is for sight only. */
  const input = (key: string, label: string, value: string, onChange: (value: string) => void, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => {
    const messages = errors[key];
    return <div className="min-w-0">
      <input aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} disabled={pending} autoComplete="off" className={inputClass}
        aria-invalid={!!messages} aria-describedby={messages ? `${key}-error` : undefined} {...extra} />
      {messages && <p id={`${key}-error`} className="mt-1 text-[12.5px] text-[var(--color-clay)]">{messages.join(" ")}</p>}
    </div>;
  };
  const tick = (label: string, row: { phone: string; publishPhone: boolean }, onChange: (on: boolean) => void) => <label className="flex min-h-10 items-center gap-2 text-sm">
    <input type="checkbox" className="h-4.5 w-4.5 accent-[var(--color-pine)]" aria-label={`Print the mobile of ${label}`} checked={row.publishPhone && !!row.phone.trim()} disabled={pending || !row.phone.trim()} onChange={(event) => onChange(event.target.checked)} />
    <span aria-hidden="true" className="sm:hidden">Print mobile</span>
  </label>;

  return <form ref={form} onSubmit={submit} noValidate className="min-w-0">
    {earlier && <div className="mb-7 flex flex-wrap items-center gap-x-5 gap-y-2 border-y border-line py-3">
      <p className="min-w-0 flex-1 basis-80 text-sm" role="status">{filled
        ? `Filled in from ${earlier.termName}. Check each name: a batch may have a new representative. Nothing is saved yet.`
        : `${earlier.termName} had a representative for ${earlier.rows.representatives.length} of these ${batches.length} batches, and ${count(earlier.rows.contacts.length, "query contact")}.`}</p>
      <button type="button" className={buttonClass.secondary} disabled={pending} onClick={fill}>Fill in empty rows from {earlier.termName}</button>
    </div>}

    <section aria-labelledby="contacts-representatives" className="mb-9">
      <h2 id="contacts-representatives" className={sectionHeading}>Class representatives</h2>
      <p className="mb-3 max-w-[70ch] text-sm">One for each batch of this term. Leave a name empty if there is none; the routine then prints “Not listed”. Tick “Print mobile” when the person agrees. Changing a name clears the tick, also when you correct a spelling.</p>
      {batches.length === 0 && <p className="text-sm text-muted">No batch has been placed in this term yet.</p>}
      <div className="grid gap-x-9 gap-y-6 lg:grid-cols-2">
        {STREAMS.map(([stream, title, short]) => {
          const list = batches.filter((batch) => batch.stream === stream);
          return list.length > 0 && <div key={stream} role="group" aria-label={title} className="min-w-0">
            <h3 className="border-b-2 border-[var(--color-pine)] pb-1 text-[15px] font-semibold">{title}</h3>
            <div aria-hidden="true" className={`${repGrid} ${heads} pb-1 pt-2`}><span>Batch</span><span>Name</span><span>Mobile</span><span>Print mobile</span></div>
            {list.map((batch) => {
              const row = byBatch.get(batch.id)!, name = `${short}-${batch.label}`;
              return <div key={batch.id} className={`${repGrid} items-start border-t border-line-soft py-1.5`}>
                <span className="pt-2.5 text-sm font-semibold tabular">{batch.label}</span>
                {input(fieldKey("representative", batch.id, "fullName"), `Name, ${name}`, row.fullName, (value) => setRepresentative(batch.id, (old) => renamed(old, value)), { placeholder: "Not listed" })}
                <div className="col-start-2 sm:col-start-auto">{input(fieldKey("representative", batch.id, "phone"), `Mobile, ${name}`, row.phone, (phone) => setRepresentative(batch.id, (old) => ({ ...old, phone })), { type: "tel" })}</div>
                <div className="col-start-2 sm:col-start-auto">{tick(name, row, (publishPhone) => setRepresentative(batch.id, (old) => ({ ...old, publishPhone })))}</div>
              </div>;
            })}
          </div>;
        })}
      </div>
    </section>

    <section aria-labelledby="contacts-queries" className="mb-7">
      <h2 id="contacts-queries" className={sectionHeading}>Contacts for any query</h2>
      <p className="mb-3 max-w-[70ch] text-sm">Printed under the representatives, in this order.</p>
      {contacts.length > 0 && <div aria-hidden="true" className={`${contactGrid} ${heads} pb-1`}><span>Name</span><span>Role</span><span>Mobile</span><span>Print mobile</span><span /></div>}
      {contacts.map((row, index) => {
        const which = `contact ${index + 1}`;
        return <div key={row.key} role="group" aria-label={`Contact ${index + 1}`} className={`${contactGrid} items-start border-t border-line-soft py-2.5 sm:py-1.5`}>
          {input(fieldKey("contact", index, "fullName"), `Name, ${which}`, row.fullName, (value) => setContact(row.key, (old) => renamed(old, value)), { placeholder: "Name" })}
          {input(fieldKey("contact", index, "designation"), `Role, ${which}`, row.designation, (designation) => setContact(row.key, (old) => ({ ...old, designation })), { placeholder: "Role" })}
          {input(fieldKey("contact", index, "phone"), `Mobile, ${which}`, row.phone, (phone) => setContact(row.key, (old) => ({ ...old, phone })), { type: "tel", placeholder: "Mobile" })}
          {tick(which, row, (publishPhone) => setContact(row.key, (old) => ({ ...old, publishPhone })))}
          <div className="flex min-h-10 items-center gap-2">
            <button type="button" className={buttonClass.small} aria-label={`Move ${which} up`} disabled={pending || index === 0} onClick={() => { onResult(null); setContacts((list) => { const next = [...list]; [next[index - 1], next[index]] = [next[index], next[index - 1]]; return next; }); }}><ArrowUp size={14} aria-hidden="true" /></button>
            <button type="button" className={buttonClass.small} aria-label={`Remove ${which}`} disabled={pending} onClick={() => { onResult(null); setContacts((list) => list.filter((other) => other.key !== row.key)); addButton.current?.focus(); }}>Remove</button>
          </div>
        </div>;
      })}
      <button ref={addButton} type="button" className={`${buttonClass.secondary} mt-3`} disabled={pending || contacts.length >= CONTACT_LIMIT}
        onClick={() => setContacts((list) => [...list, { id: null, fullName: "", designation: "", phone: "", publishPhone: false, key: nextKey.current++ }])}>Add a contact</button>
      {contacts.length >= CONTACT_LIMIT && <p className="mt-1.5 text-[12.5px] text-muted">At most {CONTACT_LIMIT} contacts.</p>}
    </section>

    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-4">
      <button className={buttonClass.primary} disabled={pending}>{pending ? "Saving…" : "Save contacts"}</button>
      <p className="text-sm text-muted">{named} of {count(batches.length, "batch", "batches")} {named === 1 ? "has" : "have"} a representative · {count(contacts.length, "query contact")}</p>
    </div>
  </form>;
}
