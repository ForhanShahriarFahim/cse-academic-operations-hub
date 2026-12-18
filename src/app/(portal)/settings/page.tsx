import Link from "next/link";
import { TermWriteProvider } from "@/components/term-write-context";
import { getPortalData } from "@/lib/data";
import { EmptyNote, PageHeader, Panel } from "@/components/ui";
import { getTermPolicyView } from "@/lib/academic-operations";
import { PolicyPanel } from "@/components/policy/policy-panel";
import { impactInput, policyApproverIds, priorFigures, proposalImpact } from "@/lib/policy-store";
import { can, requireActor } from "@/lib/auth";
import { dhakaToday } from "@/lib/room-lifecycle";
import { ActiveTermUnavailable, type TermProblem } from "@/lib/term-state";
import {
  loadInstitutionProfile,
  loadSettingsAuditHistory,
  loadSettingsDataStatus,
} from "@/lib/institution-store";
import { loadDecisionRegister, loadDecisionTermOptions } from "@/lib/decision-register-store";
import { parseDecisionFilters, parseSettingsTab, summarizeDecisions, type SettingsTab } from "@/lib/decision-register";
import { InstitutionProfilePanel } from "@/components/settings/institution-profile-panel";
import { DecisionRegisterPanel } from "@/components/settings/decision-register-panel";
import { DataStatusPanel } from "@/components/settings/data-status-panel";

export const dynamic = "force-dynamic";

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const actor = await requireActor();
  const params = await searchParams;
  const activeTab: SettingsTab = parseSettingsTab(params.tab);
  const decisionFilters = parseDecisionFilters(params);

  const [
    canEditProfile,
    canManagePolicy,
    canApprovePolicy,
    canManageUsers,
    profile,
    profileHistory,
    decisions,
    termOptions,
    dataStatus,
  ] = await Promise.all([
    can(actor, "manage_institution_profile"),
    can(actor, "manage_policy"),
    can(actor, "approve_policy"),
    can(actor, "manage_users"),
    loadInstitutionProfile(),
    loadSettingsAuditHistory("institution_profile"),
    loadDecisionRegister(),
    loadDecisionTermOptions(),
    loadSettingsDataStatus(),
  ]);

  const decisionSummary = summarizeDecisions(decisions);

  // Gracefully tolerate absent or ambiguous active terms so Institution Profile,
  // Decision Register, Term links and Data Status remain usable.
  let portalData: Awaited<ReturnType<typeof getPortalData>> | null = null;
  let termProblem: TermProblem | null = null;
  if (activeTab === "policy") {
    try {
      portalData = await getPortalData();
    } catch (error) {
      if (error instanceof ActiveTermUnavailable) termProblem = error.problem;
      else throw error;
    }
  }

  let policySection: React.ReactNode = null;
  if (activeTab === "policy") {
    if (portalData) {
      const view = await getTermPolicyView(portalData.term);
      const policy = view.policy!;
      const priors = priorFigures(policy);
      const open = policy.open
        ? {
            row: policy.open,
            prior: priors[policy.open.id] ?? null,
            ...proposalImpact(
              policy,
              { effectiveFrom: policy.open.effectiveFrom, figures: policy.open.figures },
              await impactInput(portalData, dhakaToday()),
            ),
          }
        : null;
      const otherApprovers = policy.open
        ? (await policyApproverIds()).filter((id) => id !== policy.open!.proposedById).length
        : 0;

      policySection = (
        <TermWriteProvider value={portalData.writeContext}>
          <PolicyPanel
            term={portalData.term}
            current={view.current}
            evaluationDate={view.evaluationDate}
            baseline={policy.baseline?.figures ?? null}
            legacy={policy.baseline ? { theory: policy.baseline.theoryCreditHours, sessional: policy.baseline.sessionalCreditHours } : null}
            history={policy.history}
            priorFigures={priors}
            open={open}
            abilities={{ propose: canManagePolicy, approve: canApprovePolicy, actorId: actor.id }}
            otherApprovers={otherApprovers}
          />
        </TermWriteProvider>
      );
    } else {
      policySection = (
        <EmptyNote>
          {termProblem === "ambiguous"
            ? "More than one academic term is currently active. Resolve the active-term state before editing term policy versions."
            : "No academic term is currently active. Activate a term on Academic terms to manage effective-dated policy versions."}
        </EmptyNote>
      );
    }
  }

  const tabs: Array<{ id: SettingsTab; label: string; count?: number }> = [
    { id: "profile", label: "Institution profile" },
    { id: "policy", label: "Academic policies & terms" },
    { id: "decisions", label: "Decision register", count: decisionSummary.activeTotal },
    { id: "status", label: "Data & import status" },
  ];

  const activeTerm = dataStatus.terms.active;

  return (
    <div className="min-w-0">
      <PageHeader
        context="Administration"
        title="Decisions & settings"
        description="Manage institution identity and printed headers, term academic policies, the institutional decision register, and live data status."
      />

      <nav aria-label="Settings sections" className="mb-5 flex flex-wrap gap-2 border-b border-[var(--color-line)] pb-3">
        {tabs.map((tab) => {
          const current = activeTab === tab.id;
          return (
            <Link
              key={tab.id}
              href={`/settings?tab=${tab.id}`}
              aria-current={current ? "page" : undefined}
              className={`inline-flex min-h-10 items-center gap-2 rounded-md border px-3.5 text-[13px] font-semibold transition-colors max-sm:w-full max-sm:justify-between ${
                current
                  ? "border-[var(--color-pine)] bg-[var(--color-pine)] text-white"
                  : "border-[var(--color-line)] bg-white text-ink-2 hover:bg-wash"
              }`}
            >
              <span>{tab.label}</span>
              {tab.count != null ? (
                <span className={`rounded-full px-1.5 py-0.5 font-mono text-[11px] ${current ? "bg-white/20 text-white" : "bg-wash text-ink-2"}`}>
                  {tab.count}
                </span>
              ) : null}
            </Link>
          );
        })}
      </nav>

      {activeTab === "profile" ? (
        <InstitutionProfilePanel profile={profile} canEdit={canEditProfile} initialHistory={profileHistory} />
      ) : null}

      {activeTab === "policy" ? (
        <div className="min-w-0 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Link href="/terms" className="block rounded-lg border border-[var(--color-line)] bg-white p-3.5 hover:border-[var(--color-pine)]">
              <p className="font-display text-[15px] font-semibold text-[var(--color-pine)]">Academic terms →</p>
              <p className="mt-0.5 text-[12px] text-muted">
                {activeTerm ? `${activeTerm.name} active` : "No active term"} · Drafts &amp; archived publications
              </p>
            </Link>
            <Link href="/routine/periods" className="block rounded-lg border border-[var(--color-line)] bg-white p-3.5 hover:border-[var(--color-pine)]">
              <p className="font-display text-[15px] font-semibold text-[var(--color-pine)]">Days &amp; periods →</p>
              <p className="mt-0.5 text-[12px] text-muted">Term time grids, breaks &amp; batch day exceptions</p>
            </Link>
            {activeTerm ? (
              <Link href={`/terms/${activeTerm.id}/calendar`} className="block rounded-lg border border-[var(--color-line)] bg-white p-3.5 hover:border-[var(--color-pine)]">
                <p className="font-display text-[15px] font-semibold text-[var(--color-pine)]">Term calendar →</p>
                <p className="mt-0.5 text-[12px] text-muted">Teaching dates, holidays, closures &amp; day swaps</p>
              </Link>
            ) : (
              <Panel title="Term calendar">
                <p className="text-[12px] text-muted">Activate a term to open its academic calendar.</p>
              </Panel>
            )}
            {canManageUsers ? (
              <Link href="/access" className="block rounded-lg border border-[var(--color-line)] bg-white p-3.5 hover:border-[var(--color-pine)]">
                <p className="font-display text-[15px] font-semibold text-[var(--color-pine)]">Users &amp; roles →</p>
                <p className="mt-0.5 text-[12px] text-muted">Accounts, sign-in methods &amp; capability scopes</p>
              </Link>
            ) : (
              <Link href="/settings?tab=decisions" className="block rounded-lg border border-[var(--color-line)] bg-white p-3.5 hover:border-[var(--color-pine)]">
                <p className="font-display text-[15px] font-semibold text-[var(--color-pine)]">Decision register →</p>
                <p className="mt-0.5 text-[12px] text-muted">{decisionSummary.openBlocking} blocking · {decisionSummary.decided} decided</p>
              </Link>
            )}
          </div>

          {policySection}
        </div>
      ) : null}

      {activeTab === "decisions" ? (
        <DecisionRegisterPanel
          decisions={decisions}
          terms={termOptions}
          canEdit={canManagePolicy}
          initialFilters={decisionFilters}
        />
      ) : null}

      {activeTab === "status" ? <DataStatusPanel status={dataStatus} /> : null}
    </div>
  );
}
