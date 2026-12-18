import Link from "next/link";
import { Badge, Notice, Panel, StatCard } from "@/components/ui";
import type { SettingsDataStatus } from "@/lib/institution-store";

const formatStamp = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dhaka",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));

export function DataStatusPanel({ status }: { status: SettingsDataStatus }) {
  return (
    <div className="min-w-0 space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard
          label="Active term"
          value={status.terms.active?.name ?? (status.terms.ambiguousActiveCount > 1 ? "Ambiguous" : "None")}
          tone={status.terms.active ? "good" : "warn"}
        />
        <StatCard
          label="Published routine"
          value={status.publication ? `v${status.publication.versionNumber}` : "Draft only"}
          tone={status.publication ? "good" : "warn"}
        />
        <StatCard
          label="Source reconciliations"
          value={status.reconciliations.total === 0 ? "0" : `${status.reconciliations.pending} open / ${status.reconciliations.total}`}
          tone={status.reconciliations.pending > 0 ? "warn" : "good"}
        />
        <StatCard
          label="Applied migrations"
          value={status.appliedMigrations != null ? String(status.appliedMigrations) : "Unavailable"}
        />
      </div>

      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <Panel title="Connected database & academic terms" sub="Live counts read from the active database.">
          <dl className="space-y-2 text-[13px]">
            {[
              ["Database adapter", status.databaseAdapter === "postgresql" ? "PostgreSQL" : "PGlite (local embedded storage)"],
              ["Active term", status.terms.active
                ? `${status.terms.active.name} (${status.terms.active.startDate} → ${status.terms.active.endDate})`
                : status.terms.ambiguousActiveCount > 1
                  ? `${status.terms.ambiguousActiveCount} active terms detected — resolve before term writes`
                  : "No active term selected"],
              ["Academic terms total", `${status.terms.total} (${status.terms.draftCount} draft · ${status.terms.completedCount} completed)`],
              ["Latest publication", status.publication
                ? `Version ${status.publication.versionNumber}${status.publication.publishedAt ? ` · ${formatStamp(status.publication.publishedAt)}` : ""}${status.publication.publishedBy ? ` by ${status.publication.publishedBy}` : ""}`
                : "Not yet published for active term"],
              ["Public routine contacts", status.publication
                ? status.publication.contactsIncluded ? "Included (D-02 allowlist)" : "Redacted"
                : "N/A (no published version)"],
            ].map(([k, v]) => (
              <div key={k} className="flex flex-wrap gap-x-3 gap-y-0.5 border-b border-[var(--color-line-soft)]/70 pb-1.5">
                <dt className="w-40 shrink-0 text-[11.5px] font-semibold uppercase tracking-wide text-muted">{k}</dt>
                <dd className="min-w-0 flex-1 font-medium [overflow-wrap:anywhere]">{v}</dd>
              </div>
            ))}
          </dl>
        </Panel>

        <Panel title="Directory & governance readiness" sub="Actual counts across planning tables and the decision register.">
          <dl className="space-y-2 text-[13px]">
            {[
              ["Teachers", `${status.directory.teachersTotal} total · ${status.directory.teachersActive} active · ${status.directory.teachersUnresolved} unresolved · ${status.directory.teachersVacancy} vacancy placeholder`],
              ["Rooms", `${status.directory.roomsTotal} total · ${status.directory.roomsActive} active`],
              ["Batches & placements", `${status.directory.batchesTotal} cohorts · ${status.directory.activeTermPlacements} placements in active term`],
              ["Courses & offerings", `${status.directory.catalogCoursesTotal} catalog courses · ${status.directory.activeTermOfferings} offerings in active term`],
              ["Decision register", `${status.decisions.decided} of ${status.decisions.activeTotal} active decided · ${status.decisions.openBlocking} blocking open · ${status.decisions.openOperational} operational open`],
            ].map(([k, v]) => (
              <div key={k} className="flex flex-wrap gap-x-3 gap-y-0.5 border-b border-[var(--color-line-soft)]/70 pb-1.5">
                <dt className="w-40 shrink-0 text-[11.5px] font-semibold uppercase tracking-wide text-muted">{k}</dt>
                <dd className="min-w-0 flex-1 font-medium [overflow-wrap:anywhere]">{v}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-3 flex flex-wrap gap-2 text-[12.5px]">
            <Link href="/terms" className="font-semibold text-[var(--color-pine)] underline underline-offset-2">Academic terms</Link>
            <span className="text-muted">·</span>
            <Link href="/publications" className="font-semibold text-[var(--color-pine)] underline underline-offset-2">Publications</Link>
            <span className="text-muted">·</span>
            <Link href="/settings?tab=decisions" className="font-semibold text-[var(--color-pine)] underline underline-offset-2">Decision register</Link>
          </div>
        </Panel>
      </div>

      <Notice tone={status.databaseAdapter === "pglite" ? "warn" : "info"} title="Storage & import governance">
        <span className="inline-flex flex-wrap items-center gap-1.5">
          <Badge tone={status.databaseAdapter === "pglite" ? "gold" : "pine"}>
            {status.databaseAdapter === "pglite" ? "Local PGlite" : "PostgreSQL"}
          </Badge>
          {status.databaseAdapter === "pglite"
            ? "Embedded PGlite is local development storage, not hosted production storage. Always take a cold backup before migrating institutional data; never run db:reset against real records."
            : "Connected to PostgreSQL. Preserve term history with forward-only migrations and verified encrypted backups before any institutional cutover."}
        </span>
      </Notice>
    </div>
  );
}
