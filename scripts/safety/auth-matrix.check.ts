/**
 * AUTH-01A (#1) safety group: static completeness guard over all Server Actions
 * and HTTP Route Handlers, migration 0035->0036 upgrade/trigger guard, real-session
 * adversarial denial matrix, D-02 public contacts immutability, unconfigured 503
 * fail-closed check, and PostgreSQL/PGlite first-admin bootstrap/recovery.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pgliteFactory, withHandle, type DatabaseFactory, type SafetyDatabase } from "./database";
import { MIGRATIONS_FOLDER, createOwnedRun, removeOwnedRun } from "./pglite";
import { withDisposableCluster } from "./pg-cluster";
import { factoryFor } from "./postgres.check";
import { REPO_ROOT } from "./targets";

const SCENARIOS = path.join(REPO_ROOT, "scripts", "safety", "children", "auth-matrix-scenarios.ts");
const UNCONFIGURED = path.join(REPO_ROOT, "scripts", "safety", "children", "auth-unconfigured.ts");
const ORIGIN = "http://auth01a.safe01.invalid";
const LAST_BEFORE_AUTH01A = 35; // 0035_meeting-revisions

const envInputs = () => ({ BETTER_AUTH_SECRET: randomBytes(32).toString("hex"), BETTER_AUTH_URL: ORIGIN });

async function using<T>(database: SafetyDatabase, work: () => Promise<T>): Promise<T> {
  try { return await work(); } finally { await database.dispose(); }
}

/**
 * Exhaustive classification of every exported async function in every `"use server"`
 * module under `src/lib/` (150 functions across 30 modules). Any newly added Server
 * Action that is not classified here fails the AUTH-01A safety check immediately.
 */
const SERVER_ACTION_MANIFEST: Record<string, "guarded_mutation" | "authenticated_read" | "self_service_unauth"> = {
  // academic-actions.ts
  "src/lib/academic-actions.ts#updateAcademicPolicyAction": "guarded_mutation",
  "src/lib/academic-actions.ts#createExtraLoadClassAction": "guarded_mutation",
  "src/lib/academic-actions.ts#deleteExtraLoadClassAction": "guarded_mutation",
  "src/lib/academic-actions.ts#createManualTopSheetRowAction": "guarded_mutation",
  "src/lib/academic-actions.ts#deleteManualTopSheetRowAction": "guarded_mutation",
  "src/lib/academic-actions.ts#upsertStudentAction": "guarded_mutation",
  "src/lib/academic-actions.ts#importStudentCsvAction": "guarded_mutation",
  "src/lib/academic-actions.ts#deactivateStudentAction": "guarded_mutation",
  "src/lib/academic-actions.ts#createAttendanceSessionAction": "guarded_mutation",
  "src/lib/academic-actions.ts#saveAttendanceAction": "guarded_mutation",
  "src/lib/academic-actions.ts#deleteAttendanceSessionAction": "guarded_mutation",
  "src/lib/academic-actions.ts#changeAttendanceSessionAction": "guarded_mutation",
  "src/lib/academic-actions.ts#changeAttendanceDetailsAction": "guarded_mutation",
  "src/lib/academic-actions.ts#lockSubmittedAttendanceAction": "guarded_mutation",
  "src/lib/academic-actions.ts#attendanceSessionHistoryAction": "authenticated_read",
  // actions.ts
  "src/lib/actions.ts#createMeetingAction": "guarded_mutation",
  "src/lib/actions.ts#moveMeetingAction": "guarded_mutation",
  "src/lib/actions.ts#updateMeetingAction": "guarded_mutation",
  "src/lib/actions.ts#deleteMeetingAction": "guarded_mutation",
  "src/lib/actions.ts#deleteExternalAction": "guarded_mutation",
  // auth/account-actions.ts
  "src/lib/auth/account-actions.ts#inspectLinkAction": "self_service_unauth",
  "src/lib/auth/account-actions.ts#setPasswordWithLinkAction": "self_service_unauth",
  "src/lib/auth/account-actions.ts#changeOwnPasswordAction": "guarded_mutation",
  "src/lib/auth/account-actions.ts#signOutOtherSessionsAction": "guarded_mutation",
  // auth/admin-actions.ts
  "src/lib/auth/admin-actions.ts#createAccountAction": "guarded_mutation",
  "src/lib/auth/admin-actions.ts#updateDetailsAction": "guarded_mutation",
  "src/lib/auth/admin-actions.ts#setMethodsAction": "guarded_mutation",
  "src/lib/auth/admin-actions.ts#issueLinkAction": "guarded_mutation",
  "src/lib/auth/admin-actions.ts#revokeLinkAction": "guarded_mutation",
  "src/lib/auth/admin-actions.ts#clearLockAction": "guarded_mutation",
  "src/lib/auth/admin-actions.ts#signOutEverywhereAction": "guarded_mutation",
  "src/lib/auth/admin-actions.ts#setStatusAction": "guarded_mutation",
  "src/lib/auth/admin-actions.ts#grantRoleAction": "guarded_mutation",
  "src/lib/auth/admin-actions.ts#endRoleAction": "guarded_mutation",
  // auth/sign-in-actions.ts
  "src/lib/auth/sign-in-actions.ts#signInWithPasswordAction": "self_service_unauth",
  // batch-actions.ts
  "src/lib/batch-actions.ts#saveBatchAction": "guarded_mutation",
  // calendar-actions.ts
  "src/lib/calendar-actions.ts#changeCalendarAction": "guarded_mutation",
  "src/lib/calendar-actions.ts#previewCalendarCsvAction": "guarded_mutation",
  "src/lib/calendar-actions.ts#commitCalendarCsvAction": "guarded_mutation",
  "src/lib/calendar-actions.ts#copyCalendarAction": "guarded_mutation",
  "src/lib/calendar-actions.ts#loadCalendarChangesAction": "authenticated_read",
  // certificate-actions.ts
  "src/lib/certificate-actions.ts#uploadSignatureAction": "guarded_mutation",
  "src/lib/certificate-actions.ts#importInstitutionLogoToCertificatesAction": "guarded_mutation",
  "src/lib/certificate-actions.ts#setSignatureStatusAction": "guarded_mutation",
  "src/lib/certificate-actions.ts#deleteSignatureAction": "guarded_mutation",
  "src/lib/certificate-actions.ts#createTemplateAction": "guarded_mutation",
  "src/lib/certificate-actions.ts#editTemplateDetailsAction": "guarded_mutation",
  "src/lib/certificate-actions.ts#setTemplateArchiveAction": "guarded_mutation",
  "src/lib/certificate-actions.ts#deleteTemplateAction": "guarded_mutation",
  "src/lib/certificate-actions.ts#createDraftVersionAction": "guarded_mutation",
  "src/lib/certificate-actions.ts#saveDraftVersionAction": "guarded_mutation",
  "src/lib/certificate-actions.ts#replaceDraftBackgroundAction": "guarded_mutation",
  "src/lib/certificate-actions.ts#activateVersionAction": "guarded_mutation",
  "src/lib/certificate-actions.ts#discardDraftVersionAction": "guarded_mutation",
  "src/lib/certificate-actions.ts#searchCertificateStudentsAction": "authenticated_read",
  "src/lib/certificate-actions.ts#issueCertificateAction": "guarded_mutation",
  "src/lib/certificate-actions.ts#recordReprintAction": "guarded_mutation",
  "src/lib/certificate-actions.ts#voidCertificateAction": "guarded_mutation",
  "src/lib/certificate-actions.ts#searchRegisterAction": "authenticated_read",
  // certificate-bulk-actions.ts
  "src/lib/certificate-bulk-actions.ts#loadPortalBatchRecipientsAction": "authenticated_read",
  "src/lib/certificate-bulk-actions.ts#loadPortalCourseRecipientsAction": "authenticated_read",
  "src/lib/certificate-bulk-actions.ts#inspectCertificateSpreadsheetAction": "guarded_mutation",
  "src/lib/certificate-bulk-actions.ts#parseCertificateSpreadsheetAction": "guarded_mutation",
  "src/lib/certificate-bulk-actions.ts#previewBulkCertificatesAction": "guarded_mutation",
  "src/lib/certificate-bulk-actions.ts#commitBulkCertificatesAction": "guarded_mutation",
  "src/lib/certificate-bulk-actions.ts#recordBulkReprintAction": "guarded_mutation",
  "src/lib/certificate-bulk-actions.ts#prepareBulkZipDownloadAction": "authenticated_read",
  "src/lib/certificate-bulk-actions.ts#recordBulkZipDownloadAction": "guarded_mutation",
  "src/lib/certificate-bulk-actions.ts#voidBulkRunRemainingAction": "guarded_mutation",
  // class-change-actions.ts & class-change-search.ts
  "src/lib/class-change-actions.ts#checkClassChangeAction": "guarded_mutation",
  "src/lib/class-change-actions.ts#recordClassChangeAction": "guarded_mutation",
  "src/lib/class-change-actions.ts#withdrawClassChangeAction": "guarded_mutation",
  "src/lib/class-change-search.ts#availabilityAction": "authenticated_read",
  "src/lib/class-change-search.ts#makeupSlotsAction": "authenticated_read",
  // class-group-actions.ts
  "src/lib/class-group-actions.ts#changeClassGroupAction": "guarded_mutation",
  "src/lib/class-group-actions.ts#loadClassGroupChangesAction": "authenticated_read",
  "src/lib/class-group-actions.ts#startClassGroupsAction": "guarded_mutation",
  // commitment-actions.ts
  "src/lib/commitment-actions.ts#createExternalAction": "guarded_mutation",
  "src/lib/commitment-actions.ts#editExternalAction": "guarded_mutation",
  "src/lib/commitment-actions.ts#verifyExternalAction": "guarded_mutation",
  "src/lib/commitment-actions.ts#returnExternalAction": "guarded_mutation",
  "src/lib/commitment-actions.ts#archiveExternalAction": "guarded_mutation",
  "src/lib/commitment-actions.ts#reactivateExternalAction": "guarded_mutation",
  "src/lib/commitment-actions.ts#setExternalLinkAction": "guarded_mutation",
  // course-actions.ts
  "src/lib/course-actions.ts#saveCourseAction": "guarded_mutation",
  "src/lib/course-actions.ts#loadCourseChangesAction": "authenticated_read",
  // decision-register-actions.ts
  "src/lib/decision-register-actions.ts#createDecisionAction": "guarded_mutation",
  "src/lib/decision-register-actions.ts#updateDecisionAction": "guarded_mutation",
  "src/lib/decision-register-actions.ts#setDecisionArchiveAction": "guarded_mutation",
  "src/lib/decision-register-actions.ts#loadSettingsHistoryAction": "authenticated_read",
  // duty-actions.ts
  "src/lib/duty-actions.ts#createDutyAction": "guarded_mutation",
  "src/lib/duty-actions.ts#editDutyAction": "guarded_mutation",
  "src/lib/duty-actions.ts#addAssigneesAction": "guarded_mutation",
  "src/lib/duty-actions.ts#removeAssigneeAction": "guarded_mutation",
  "src/lib/duty-actions.ts#setDutyDoneAction": "guarded_mutation",
  "src/lib/duty-actions.ts#setDutyStatusAction": "guarded_mutation",
  "src/lib/duty-actions.ts#courseTeachersAction": "authenticated_read",
  // extra-load-claim-actions.ts
  "src/lib/extra-load-claim-actions.ts#submitRecordedClaimAction": "guarded_mutation",
  "src/lib/extra-load-claim-actions.ts#submitManualClaimAction": "guarded_mutation",
  "src/lib/extra-load-claim-actions.ts#withdrawClaimAction": "guarded_mutation",
  "src/lib/extra-load-claim-actions.ts#decideClaimAction": "guarded_mutation",
  "src/lib/extra-load-claim-actions.ts#createPaymentBatchAction": "guarded_mutation",
  "src/lib/extra-load-claim-actions.ts#updatePaymentBatchAction": "guarded_mutation",
  "src/lib/extra-load-claim-actions.ts#markPaymentBatchPaidAction": "guarded_mutation",
  "src/lib/extra-load-claim-actions.ts#cancelPaymentBatchAction": "guarded_mutation",
  // institution-actions.ts
  "src/lib/institution-actions.ts#updateInstitutionProfileAction": "guarded_mutation",
  "src/lib/institution-actions.ts#uploadInstitutionLogoAction": "guarded_mutation",
  "src/lib/institution-actions.ts#removeInstitutionLogoAction": "guarded_mutation",
  // leave-actions.ts
  "src/lib/leave-actions.ts#saveLeaveTypeAction": "guarded_mutation",
  "src/lib/leave-actions.ts#setLeaveTypeStatusAction": "guarded_mutation",
  "src/lib/leave-actions.ts#previewLeaveAction": "guarded_mutation",
  "src/lib/leave-actions.ts#addLeaveAttachmentsAction": "guarded_mutation",
  "src/lib/leave-actions.ts#removeLeaveAttachmentAction": "guarded_mutation",
  "src/lib/leave-actions.ts#applyLeaveAction": "guarded_mutation",
  "src/lib/leave-actions.ts#decideLeaveAction": "guarded_mutation",
  "src/lib/leave-actions.ts#withdrawLeaveAction": "guarded_mutation",
  "src/lib/leave-actions.ts#cancelLeaveAction": "guarded_mutation",
  // offering-actions.ts
  "src/lib/offering-actions.ts#changeOfferingsAction": "guarded_mutation",
  "src/lib/offering-actions.ts#loadOfferingChangesAction": "authenticated_read",
  // policy-actions.ts
  "src/lib/policy-actions.ts#proposePolicyChangeAction": "guarded_mutation",
  "src/lib/policy-actions.ts#previewPolicyChangeAction": "guarded_mutation",
  "src/lib/policy-actions.ts#decidePolicyChangeAction": "guarded_mutation",
  // publication-review-actions.ts
  "src/lib/publication-review-actions.ts#submitRoutineRequestAction": "guarded_mutation",
  "src/lib/publication-review-actions.ts#decideRoutineRequestAction": "guarded_mutation",
  "src/lib/publication-review-actions.ts#publishRoutineRequestAction": "guarded_mutation",
  // routine-contacts-actions.ts
  "src/lib/routine-contacts-actions.ts#saveRoutineContactsAction": "guarded_mutation",
  // rollover-actions.ts
  "src/lib/rollover-actions.ts#prepareRolloverAction": "guarded_mutation",
  // room-actions.ts & room-maintenance-actions.ts
  "src/lib/room-actions.ts#lifecycleRoomAction": "guarded_mutation",
  "src/lib/room-actions.ts#loadRoomChangesAction": "authenticated_read",
  "src/lib/room-actions.ts#saveRoomAction": "guarded_mutation",
  "src/lib/room-maintenance-actions.ts#saveMaintenanceAction": "guarded_mutation",
  // routine-bulk-actions.ts
  "src/lib/routine-bulk-actions.ts#copyRoutinePatternAction": "guarded_mutation",
  "src/lib/routine-bulk-actions.ts#bulkMoveMeetingsAction": "guarded_mutation",
  "src/lib/routine-bulk-actions.ts#undoCopiedMeetingsAction": "guarded_mutation",
  // routine-carry-actions.ts
  "src/lib/routine-carry-actions.ts#carryClassTimesAction": "guarded_mutation",
  "src/lib/routine-carry-actions.ts#undoCarryAction": "guarded_mutation",
  // routine-suggestion-actions.ts
  "src/lib/routine-suggestion-actions.ts#placeSuggestionsAction": "guarded_mutation",
  "src/lib/routine-suggestion-actions.ts#undoSuggestionsAction": "guarded_mutation",
  // student-directory.ts & student-roster-actions.ts
  "src/lib/student-directory.ts#searchStudents": "authenticated_read",
  "src/lib/student-directory.ts#studentDirectoryOptions": "authenticated_read",
  "src/lib/student-directory.ts#studentDetail": "authenticated_read",
  "src/lib/student-directory.ts#changeStudent": "guarded_mutation",
  "src/lib/student-roster-actions.ts#addRosterStudent": "guarded_mutation",
  "src/lib/student-roster-actions.ts#changeRosterEnrollment": "guarded_mutation",
  "src/lib/student-roster-actions.ts#reviewStudentCsv": "guarded_mutation",
  "src/lib/student-roster-actions.ts#reviewBatchEnrollment": "guarded_mutation",
  // task-actions.ts
  "src/lib/task-actions.ts#saveTaskAction": "guarded_mutation",
  "src/lib/task-actions.ts#setTaskDoneAction": "guarded_mutation",
  "src/lib/task-actions.ts#setChecklistItemAction": "guarded_mutation",
  "src/lib/task-actions.ts#deleteTaskAction": "guarded_mutation",
  // teacher-actions.ts
  "src/lib/teacher-actions.ts#saveTeacherAction": "guarded_mutation",
  "src/lib/teacher-actions.ts#setTeacherStatusAction": "guarded_mutation",
  "src/lib/teacher-actions.ts#deleteTeacherAction": "guarded_mutation",
  // term-actions.ts
  "src/lib/term-actions.ts#createTermAction": "guarded_mutation",
  "src/lib/term-actions.ts#editTermAction": "guarded_mutation",
  "src/lib/term-actions.ts#saveStartingPolicyAction": "guarded_mutation",
  "src/lib/term-actions.ts#activateTermAction": "guarded_mutation",
  // time-grid-actions.ts
  "src/lib/time-grid-actions.ts#savePatternAction": "guarded_mutation",
  "src/lib/time-grid-actions.ts#deletePatternAction": "guarded_mutation",
  "src/lib/time-grid-actions.ts#setDayPlanAction": "guarded_mutation",
  "src/lib/time-grid-actions.ts#removeExceptionAction": "guarded_mutation",
  "src/lib/time-grid-actions.ts#copyGridFromTermAction": "guarded_mutation",
};

const ROUTE_HANDLER_MANIFEST: Record<string, "protected" | "public_exempt"> = {
  "src/app/(portal)/attendance/ledger/export/route.ts": "protected",
  "src/app/(portal)/attendance/roster/export/route.ts": "protected",
  "src/app/(portal)/certificates/bulk/sample/route.ts": "protected",
  "src/app/(portal)/certificates/bulk/[runId]/export/route.ts": "protected",
  "src/app/(portal)/certificates/files/[fileId]/route.ts": "protected",
  "src/app/(portal)/certificates/register/export/route.ts": "protected",
  "src/app/(portal)/extra-load/batches/[id]/export/route.ts": "protected",
  "src/app/(portal)/extra-load/export/route.ts": "protected",
  "src/app/(portal)/leave/balances/export/route.ts": "protected",
  "src/app/(portal)/leave/[id]/attachments/[attachmentId]/route.ts": "protected",
  "src/app/(portal)/routine/changes/notice/export/route.ts": "protected",
  "src/app/(portal)/routine/export/route.ts": "protected",
  "src/app/(portal)/students/import-sample/route.ts": "protected",
  "src/app/(portal)/terms/[id]/calendar/expected/export/route.ts": "protected",
  "src/app/(portal)/terms/[id]/calendar/export/route.ts": "protected",
  "src/app/(portal)/terms/[id]/calendar/import/sample/route.ts": "protected",
  "src/app/(portal)/terms/[id]/publications/[versionId]/export/route.ts": "protected",
  "src/app/api/auth/[...all]/route.ts": "public_exempt",
  "src/app/api/health/route.ts": "public_exempt",
  "src/app/api/institution/logo/[assetId]/route.ts": "public_exempt",
  "src/app/public/routine/export/route.ts": "public_exempt",
};

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

/** Static completeness guard: every "use server" export & every route.ts must be classified. */
function verifyStaticCompleteness(lines: string[]) {
  const discoveredActions = new Set<string>();
  for (const file of walkFiles(path.join(REPO_ROOT, "src", "lib"))) {
    if (!/\.(ts|tsx)$/.test(file)) continue;
    const text = readFileSync(file, "utf8");
    if (!/^\s*["']use server["'];/m.test(text)) continue;
    const rel = path.relative(REPO_ROOT, file).replace(/\\/g, "/");
    for (const match of text.matchAll(/export\s+async\s+function\s+([A-Za-z0-9_]+)/g)) {
      discoveredActions.add(`${rel}#${match[1]}`);
    }
  }
  const missingActions = [...discoveredActions].filter((k) => !(k in SERVER_ACTION_MANIFEST));
  const staleActions = Object.keys(SERVER_ACTION_MANIFEST).filter((k) => !discoveredActions.has(k));
  assert.deepEqual(missingActions, [], `Unclassified Server Actions discovered: ${missingActions.join(", ")}`);
  assert.deepEqual(staleActions, [], `Stale entries in SERVER_ACTION_MANIFEST: ${staleActions.join(", ")}`);

  const discoveredRoutes = new Set(
    walkFiles(path.join(REPO_ROOT, "src", "app"))
      .filter((f) => path.basename(f) === "route.ts")
      .map((f) => path.relative(REPO_ROOT, f).replace(/\\/g, "/")),
  );
  const missingRoutes = [...discoveredRoutes].filter((k) => !(k in ROUTE_HANDLER_MANIFEST));
  const staleRoutes = Object.keys(ROUTE_HANDLER_MANIFEST).filter((k) => !discoveredRoutes.has(k));
  assert.deepEqual(missingRoutes, [], `Unclassified route.ts handlers discovered: ${missingRoutes.join(", ")}`);
  assert.deepEqual(staleRoutes, [], `Stale entries in ROUTE_HANDLER_MANIFEST: ${staleRoutes.join(", ")}`);

  const guardedCount = Object.values(SERVER_ACTION_MANIFEST).filter((v) => v === "guarded_mutation").length;
  lines.push(`Static completeness guard: ${discoveredActions.size} Server Actions (${guardedCount} guarded mutations) and ${discoveredRoutes.size} route handlers 100% classified`);
}

/** AC-02: populated upgrade 0035 -> 0036 + idempotency + guard trigger immutability. */
async function checkUpgrade0036(factory: DatabaseFactory, lines: string[]) {
  const database = await factory("auth01a upgrade 0036");
  const scratch = createOwnedRun("auth01a migrations to 0035");
  await using(database, async () => {
    try {
      const folder = path.join(scratch.root, "drizzle-0035");
      mkdirSync(path.join(folder, "meta"), { recursive: true });
      const journal = JSON.parse(readFileSync(path.join(MIGRATIONS_FOLDER, "meta", "_journal.json"), "utf8")) as {
        entries: Array<{ idx: number; tag: string }>;
      };
      journal.entries = journal.entries.filter((entry) => entry.idx <= LAST_BEFORE_AUTH01A);
      for (const entry of journal.entries) {
        copyFileSync(path.join(MIGRATIONS_FOLDER, `${entry.tag}.sql`), path.join(folder, `${entry.tag}.sql`));
      }
      writeFileSync(path.join(folder, "meta", "_journal.json"), JSON.stringify(journal, null, 2));

      await withHandle(database, async (handle) => {
        await database.migrateFrom(handle, folder);
        const { client } = handle;
        await client.query(`insert into departments (code, name) values ('CSE', 'Computer Science & Engineering')`);
        await client.query(`insert into teachers (short_code, full_name, status) values ('T1', 'Pre-0036 Teacher', 'active')`);
        await client.query(`insert into academic_terms (name, academic_year, start_date, end_date, status) values ('Summer 2026', 2026, '2026-05-01', '2026-10-31', 'active')`);
        await client.query(`insert into batches (stream, label, intake, sort_order) values ('HSC', '22B', 'HSC 22B', 100)`);
        await client.query(`insert into class_representatives (term_id, batch_id, full_name, phone) select t.id, b.id, 'Pre-0036 CR', '01800-000001' from academic_terms t, batches b`);
        await client.query(`insert into department_contacts (term_id, full_name, designation, phone) select id, 'Pre-0036 Contact', 'Coordinator', '01700-000001' from academic_terms`);
        await client.query(`insert into portal_users (email, display_name, status) values ('sub@example.invalid', 'Submitter', 'active')`);
        await client.query(
          `insert into routine_publication_requests (term_id, content_fingerprint, change_summary, digest, submitted_by_user_id)
           select t.id, repeat('a', 64), 'Pre-0036 submission', '{}'::jsonb, u.id from academic_terms t, portal_users u`,
        );

        await database.migrateFrom(handle, MIGRATIONS_FOLDER);
        // Re-apply migration 0036 SQL directly to prove strict idempotency
        const sql0036 = readFileSync(path.join(MIGRATIONS_FOLDER, "0036_public-contact-projection.sql"), "utf8");
        for (const stmt of sql0036.split("--> statement-breakpoint").map((s) => s.trim()).filter(Boolean)) {
          await client.query(stmt);
        }

        const tRow = (await client.query<{ publish_phone: boolean; publish_email: boolean }>(`select publish_phone, publish_email from teachers where short_code = 'T1'`)).rows[0];
        assert.deepEqual(tRow, { publish_phone: true, publish_email: true });
        const crRow = (await client.query<{ publish_phone: boolean }>(`select publish_phone from class_representatives`)).rows[0];
        assert.equal(crRow.publish_phone, true);
        const dcRow = (await client.query<{ publish_phone: boolean }>(`select publish_phone from department_contacts`)).rows[0];
        assert.equal(dcRow.publish_phone, true);
        const reqRow = (await client.query<{ include_public_contacts: boolean }>(`select include_public_contacts from routine_publication_requests`)).rows[0];
        assert.equal(reqRow.include_public_contacts, true);

        // Trigger must refuse mutating include_public_contacts after submission
        await assert.rejects(
          client.query(`update routine_publication_requests set status = 'withdrawn', closed_at = now(), closed_by_user_id = submitted_by_user_id, include_public_contacts = false`),
          /can only change state/,
        );
      });
      lines.push("Upgrade 0035 → 0036: populated rows default true, reapplication is idempotent, and guard trigger blocks mutating include_public_contacts");
    } finally {
      removeOwnedRun(scratch);
    }
  });
}

async function checkMatrixScenarios(factory: DatabaseFactory, lines: string[]) {
  const database = await factory("auth01a matrix");
  await using(database, async () => {
    await withHandle(database, (handle) => database.migrate(handle));
    const unconf = await database.runChild(UNCONFIGURED, [], {});
    assert.equal(unconf.status, 0, unconf.stderr.slice(-8000) || unconf.stdout.slice(-2000));
    lines.push(...((unconf.report as { lines: string[] }).lines));
    const result = await database.runChild(SCENARIOS, [], envInputs());
    assert.equal(result.status, 0, result.stderr.slice(-16000) || result.stdout.slice(-2000));
    const report = result.report as { lines: string[] };
    lines.push(...report.lines);
  });
}

export async function checkAuthMatrix(factory: DatabaseFactory = pgliteFactory): Promise<string[]> {
  const lines: string[] = [];
  verifyStaticCompleteness(lines);
  await checkUpgrade0036(factory, lines);
  await checkMatrixScenarios(factory, lines);
  return lines;
}

export async function checkAuthMatrixPostgres(bin: string | undefined): Promise<string[]> {
  return withDisposableCluster(bin, async (cluster) => [
    `Disposable PostgreSQL ${cluster.version} cluster`,
    ...await checkAuthMatrix(factoryFor(cluster)),
  ]);
}
