"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTermActions } from "@/components/term-write-context";
import type { ActionResult } from "@/lib/action-result";

export interface PublicContactOptOutsProps {
  classRepresentatives: Array<{
    id: number;
    stream: "HSC" | "DIPLOMA";
    batchLabel: string;
    fullName: string | null;
    phone: string | null;
    publishPhone: boolean;
    isActive: boolean;
  }>;
  queryContacts: Array<{
    id: number;
    fullName: string;
    designation: string;
    phone: string;
    purpose: string;
    publishPhone: boolean;
  }>;
}

/** AUTH-01A (D-4): audited opt-out toggles for term class representatives and query contacts. */
export function PublicContactOptOuts({ classRepresentatives, queryContacts }: PublicContactOptOutsProps) {
  const { setPublicContactOptOutAction } = useTermActions();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);

  const activeReps = classRepresentatives.filter((r) => r.isActive);
  const routineQueries = queryContacts.filter((q) => q.purpose === "routine_query");

  const toggle = (kind: "class_representative" | "query_contact", id: number, publishPhone: boolean) => {
    start(async () => {
      const outcome = await setPublicContactOptOutAction({ kind, id, publishPhone });
      setResult(outcome);
      if (outcome.ok || outcome.outcome?.kind === "stale") router.refresh();
    });
  };

  return (
    <details className="rounded-lg border border-[var(--color-line)] bg-white">
      <summary className="cursor-pointer select-none px-4 py-3 text-[13px] font-semibold text-ink hover:bg-wash">
        Public contact opt-outs (D-02)
        <span className="ml-2 text-[12px] font-normal text-muted">
          Manage which active-term CR and query contact mobiles appear in future public routines
        </span>
      </summary>
      <div className="border-t border-[var(--color-line-soft)] px-4 py-3.5 text-[12.5px]">
        <p className="text-muted">
          Opt-outs apply only to future approved publications; existing published snapshots never change.
          Teacher mobile and email opt-outs are managed on each teacher&apos;s edit page in{" "}
          <Link href="/teachers" className="font-semibold text-[var(--color-pine)] underline">Teachers</Link>.
        </p>

        {result && (
          <p
            role={result.ok ? "status" : "alert"}
            className={`mt-2.5 rounded-md border px-3 py-2 text-[12px] font-semibold ${
              result.ok
                ? "border-[var(--color-pine)]/30 bg-pine-tint text-[var(--color-pine)]"
                : "border-[var(--color-clay)]/30 bg-clay-tint text-[var(--color-clay)]"
            }`}
          >
            {result.message}
          </p>
        )}

        <div className="mt-3 grid gap-4 lg:grid-cols-2">
          <div>
            <h3 className="text-[12px] font-bold uppercase tracking-wide text-muted">Class representatives</h3>
            {activeReps.length === 0 ? (
              <p className="mt-1 text-muted">No class representatives recorded for this term.</p>
            ) : (
              <div role="region" aria-label="Class representative opt-outs" tabIndex={0} className="table-region mt-1.5 overflow-x-auto">
                <table className="w-full min-w-[320px] text-[12px]">
                  <thead>
                    <tr className="border-b border-[var(--color-line-soft)] text-left text-[11px] text-muted">
                      <th className="pb-1.5 pr-2">Batch</th>
                      <th className="pb-1.5 pr-2">Name</th>
                      <th className="pb-1.5">Publish mobile</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeReps.map((rep) => (
                      <tr key={rep.id} className="border-b border-[var(--color-line-soft)]/60">
                        <td className="py-1.5 pr-2 font-mono">{rep.stream === "HSC" ? "HSC" : "DIP"} {rep.batchLabel}</td>
                        <td className="py-1.5 pr-2">{rep.fullName ?? <i className="text-muted">Not listed</i>}</td>
                        <td className="py-1.5">
                          {rep.fullName ? (
                            <label className="inline-flex items-center gap-1.5">
                              <input
                                type="checkbox"
                                checked={rep.publishPhone}
                                disabled={pending}
                                onChange={(e) => toggle("class_representative", rep.id, e.target.checked)}
                                className="h-4 w-4 accent-[var(--color-pine)]"
                              />
                              <span>{rep.publishPhone ? "Included" : "Opted out (—)"}</span>
                            </label>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div>
            <h3 className="text-[12px] font-bold uppercase tracking-wide text-muted">Department query contacts</h3>
            {routineQueries.length === 0 ? (
              <p className="mt-1 text-muted">No routine query contacts recorded for this term.</p>
            ) : (
              <div role="region" aria-label="Query contact opt-outs" tabIndex={0} className="table-region mt-1.5 overflow-x-auto">
                <table className="w-full min-w-[320px] text-[12px]">
                  <thead>
                    <tr className="border-b border-[var(--color-line-soft)] text-left text-[11px] text-muted">
                      <th className="pb-1.5 pr-2">Contact</th>
                      <th className="pb-1.5">Publish mobile</th>
                    </tr>
                  </thead>
                  <tbody>
                    {routineQueries.map((contact) => (
                      <tr key={contact.id} className="border-b border-[var(--color-line-soft)]/60">
                        <td className="py-1.5 pr-2">
                          <span className="font-semibold">{contact.fullName}</span>
                          <span className="block text-[11px] text-muted">{contact.designation}</span>
                        </td>
                        <td className="py-1.5">
                          <label className="inline-flex items-center gap-1.5">
                            <input
                              type="checkbox"
                              checked={contact.publishPhone}
                              disabled={pending}
                              onChange={(e) => toggle("query_contact", contact.id, e.target.checked)}
                              className="h-4 w-4 accent-[var(--color-pine)]"
                            />
                            <span>{contact.publishPhone ? "Included" : "Opted out (—)"}</span>
                          </label>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </details>
  );
}
