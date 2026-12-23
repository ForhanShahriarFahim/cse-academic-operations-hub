/**
 * SAFE-01 isolated safety checks. Everything runs against owned disposable
 * targets under .tmp/safe-01; the default institutional PGlite directory is
 * never opened, only its file metadata is compared before and after.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { DEFAULT_PGLITE_DIR } from "./safety/targets";
import { checkIsolation } from "./safety/isolation.check";
import { checkPerformance, checkPerformancePostgres } from "./safety/performance.check";
import { checkDatabaseEnvironment } from "./safety/environment.check";
import { checkAutoMigrate } from "./safety/auto-migrate.check";
import { checkUiTestTarget } from "./safety/ui-test.check";
import { checkRecovery } from "./safety/recovery.check";
import { checkHistory } from "./safety/history.check";
import { checkAudit } from "./safety/audit.check";
import { checkPostgres } from "./safety/postgres.check";
import { checkTimeZones, checkTimeZonesPostgres } from "./safety/time-zone.check";
import { checkAuth, checkAuthPostgres } from "./safety/auth.check";
import { checkAuthMatrix, checkAuthMatrixPostgres } from "./safety/auth-matrix.check";
import { checkClusterCleanup } from "./safety/cluster.check";
import { checkReset, checkResetPostgres } from "./safety/reset.check";
import { checkTeachers, checkTeachersPostgres } from "./safety/teacher.check";
import { checkDeletes, checkDeletesPostgres } from "./safety/delete.check";
import { checkRooms, checkRoomsPostgres } from "./safety/room.check";
import { checkRoomLifecycle, checkRoomLifecyclePostgres } from "./safety/room-lifecycle.check";
import { checkRoomMaintenance, checkRoomMaintenancePostgres } from "./safety/room-maintenance.check";
import { checkActiveTerms, checkActiveTermsPostgres } from "./safety/active-term.check";
import { checkMyDay, checkMyDayPostgres } from "./safety/my-day.check";
import { checkTasks, checkTasksPostgres } from "./safety/tasks.check";
import { checkCertificates, checkCertificatesPostgres } from "./safety/certificates.check";
import { checkCertificatesBulk, checkCertificatesBulkPostgres } from "./safety/certificates-bulk.check";
import { checkTermWorkspace, checkTermWorkspacePostgres } from "./safety/term-workspace.check";
import { checkRollover, checkRolloverPostgres } from "./safety/rollover.check";
import { checkBatches, checkBatchesPostgres } from "./safety/batch.check";
import { checkPublications, checkPublicationsPostgres } from "./safety/publication.check";
import { checkAttendance, checkAttendancePostgres } from "./safety/attendance.check";
import { checkLoadBasis, checkLoadBasisPostgres } from "./safety/load-basis.check";
import { checkPgliteLifetime } from "./safety/pglite-lifetime.check";
import { checkCourses, checkCoursesPostgres } from "./safety/course.check";
import { checkOfferings, checkOfferingsPostgres } from "./safety/offering.check";
import { checkClassGroups, checkClassGroupsPostgres, checkClassGroupStart, checkClassGroupStartPostgres } from "./safety/class-group.check";
import { checkCalendar, checkCalendarPostgres } from "./safety/calendar.check";
import { checkCalendarComplete, checkCalendarCompletePostgres } from "./safety/calendar-complete.check";
import { checkMeetingRevisions, checkMeetingRevisionsPostgres } from "./safety/meeting-revision.check";
import { checkRoutineBulk, checkRoutineBulkPostgres } from "./safety/routine-bulk.check";
import { checkRoutineCarry, checkRoutineCarryPostgres } from "./safety/routine-carry.check";
import { checkSuggestions, checkSuggestionsPostgres } from "./safety/suggestions.check";
import { checkRoutineContacts, checkRoutineContactsPostgres } from "./safety/routine-contacts.check";
import { checkAttendanceLifecycle, checkAttendanceLifecyclePostgres } from "./safety/attendance-lifecycle.check";
import { checkAttendanceSchedule, checkAttendanceSchedulePostgres } from "./safety/attendance-schedule.check";
import { checkClassChanges, checkClassChangesPostgres } from "./safety/class-change.check";
import { checkClassChangeLinks, checkClassChangeLinksPostgres } from "./safety/class-change-link.check";
import { checkLeave, checkLeavePostgres } from "./safety/leave.check";
import { checkLeaveFiles, checkLeaveFilesPostgres } from "./safety/leave-files.check";
import { checkPolicyVersions, checkPolicyVersionsPostgres } from "./safety/policy-versions.check";
import { checkCommitments, checkCommitmentsPostgres, checkCommitmentContinuity, checkCommitmentContinuityPostgres } from "./safety/commitments.check";
import { checkAttendanceMarks, checkAttendanceMarksPostgres } from "./safety/attendance-marks.check";
import { checkAttendanceLedger, checkAttendanceLedgerPostgres } from "./safety/attendance-ledger.check";
import { checkPublicationReview, checkPublicationReviewPostgres } from "./safety/publication-review.check";
import { checkExtraLoadGovernance, checkExtraLoadGovernancePostgres } from "./safety/extra-load-gov.check";
import { checkBuildIsolation, checkDeployment, checkDeploymentPostgres } from "./safety/deployment.check";
import { checkMovePostgres } from "./safety/move.check";
import { checkLogPrivacy, checkLogPrivacyPostgres } from "./safety/log-privacy.check";
import { checkInstitutionSettings, checkInstitutionSettingsPostgres } from "./safety/institution-settings.check";

function metadataFingerprint(directory: string): string {
  if (!existsSync(directory)) return "absent";
  const hash = createHash("sha256");
  const walk = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else {
        const stat = statSync(full);
        hash.update(`${path.relative(directory, full)}:${stat.size}:${stat.mtimeMs}\n`);
      }
    }
  };
  walk(directory);
  return hash.digest("hex").slice(0, 16);
}

async function main() {
  if (Object.keys(require.cache).some(file=>/[\\/]src[\\/]db[\\/]index\.ts$/.test(file))) throw new Error("Safety harness imported the configured application database; use database-free injected-adapter helpers.");
  const before = metadataFingerprint(DEFAULT_PGLITE_DIR);
  // [name, check, needs SAFE01_PG_BIN]
  const groups: Array<[string, () => Promise<string[]>, boolean?]> = [
    ["SET-01C institution profile & decision register (PGlite)", () => checkInstitutionSettings()],
    ["SET-01C institution profile & decision register (PostgreSQL)", () => checkInstitutionSettingsPostgres(process.env.SAFE01_PG_BIN), true],
    ["AUTH-01A authorization matrix & public contacts (PGlite)", () => checkAuthMatrix()],
    ["AUTH-01A authorization matrix & public contacts (PostgreSQL)", () => checkAuthMatrixPostgres(process.env.SAFE01_PG_BIN), true],
    ["GOV-01A publication review (PGlite)", checkPublicationReview],
    ["GOV-01A publication review (PostgreSQL)", () => checkPublicationReviewPostgres(process.env.SAFE01_PG_BIN), true],
    ["GOV-01B extra-load claims & payments (PGlite)", checkExtraLoadGovernance],
    ["GOV-01B extra-load claims & payments (PostgreSQL)", () => checkExtraLoadGovernancePostgres(process.env.SAFE01_PG_BIN), true],
    ["PERF-01 reads (PGlite)", () => checkPerformance()],
    ["PERF-01 reads (PostgreSQL)", () => checkPerformancePostgres(process.env.SAFE01_PG_BIN), true],
    ["CAL-01 term calendar (PGlite)", checkCalendar],
    ["CAL-01 term calendar (PostgreSQL)", () => checkCalendarPostgres(process.env.SAFE01_PG_BIN), true],
    ["CAL-01B calendar swaps/CSV/copy/expected (PGlite)", checkCalendarComplete],
    ["CAL-01B calendar swaps/CSV/copy/expected (PostgreSQL)", () => checkCalendarCompletePostgres(process.env.SAFE01_PG_BIN), true],
    ["RB-02B meeting revisions (PGlite)", checkMeetingRevisions],
    ["RB-02B meeting revisions (PostgreSQL)", () => checkMeetingRevisionsPostgres(process.env.SAFE01_PG_BIN), true],
    ["RB-02C bulk copy and move (PGlite)", checkRoutineBulk],
    ["RB-02C bulk copy and move (PostgreSQL)", () => checkRoutineBulkPostgres(process.env.SAFE01_PG_BIN), true],
    ["RUT-06A class times from an earlier term (PGlite)", checkRoutineCarry],
    ["RUT-06A class times from an earlier term (PostgreSQL)", () => checkRoutineCarryPostgres(process.env.SAFE01_PG_BIN), true],
    ["RUT-06B suggested placements (PGlite)", checkSuggestions],
    ["RUT-06B suggested placements (PostgreSQL)", () => checkSuggestionsPostgres(process.env.SAFE01_PG_BIN), true],
    ["CON-01 routine contacts (PGlite)", checkRoutineContacts],
    ["CON-01 routine contacts (PostgreSQL)", () => checkRoutineContactsPostgres(process.env.SAFE01_PG_BIN), true],
    ["CRS-01C class groups (PGlite)", checkClassGroups],
    ["CRS-01C class groups (PostgreSQL)", () => checkClassGroupsPostgres(process.env.SAFE01_PG_BIN), true],
    ["CRS-01D class group start (PGlite)", checkClassGroupStart],
    ["CRS-01D class group start (PostgreSQL)", () => checkClassGroupStartPostgres(process.env.SAFE01_PG_BIN), true],
    ["CRS-01B offerings (PGlite)", checkOfferings],
    ["CRS-01B offerings (PostgreSQL)", () => checkOfferingsPostgres(process.env.SAFE01_PG_BIN), true],
    ["CRS-01A catalog (PGlite)", checkCourses],
    ["CRS-01A catalog (PostgreSQL)", () => checkCoursesPostgres(process.env.SAFE01_PG_BIN), true],
    ["BUG-PGLITE-LIFETIME bootstrap", checkPgliteLifetime],
    ["BUG-LOAD-BASIS eligibility (PGlite)", () => checkLoadBasis()],
    ["BUG-LOAD-BASIS eligibility (PostgreSQL)", () => checkLoadBasisPostgres(process.env.SAFE01_PG_BIN), true],
    ["BUG-ATT-MARKS attendance (PGlite)", () => checkAttendance()],
    ["BUG-ATT-MARKS attendance (PostgreSQL)", () => checkAttendancePostgres(process.env.SAFE01_PG_BIN), true],
    ["ATT-03A attendance lifecycle (PGlite)", checkAttendanceLifecycle],
    ["ATT-03A attendance lifecycle (PostgreSQL)", () => checkAttendanceLifecyclePostgres(process.env.SAFE01_PG_BIN), true],
    ["RUT-05A class changes (PGlite)", checkClassChanges],
    ["RUT-05A class changes (PostgreSQL)", () => checkClassChangesPostgres(process.env.SAFE01_PG_BIN), true],
    ["RUT-05B extra-load links and search (PGlite)", checkClassChangeLinks],
    ["RUT-05B extra-load links and search (PostgreSQL)", () => checkClassChangeLinksPostgres(process.env.SAFE01_PG_BIN), true],
    ["LEAVE-01A leave (PGlite)", checkLeave],
    ["LEAVE-01A leave (PostgreSQL)", () => checkLeavePostgres(process.env.SAFE01_PG_BIN), true],
    ["LEAVE-01B leave attachments (PGlite)", checkLeaveFiles],
    ["LEAVE-01B leave attachments (PostgreSQL)", () => checkLeaveFilesPostgres(process.env.SAFE01_PG_BIN), true],
    ["TASK-01A my day (PGlite)", checkMyDay],
    ["TASK-01A my day (PostgreSQL)", () => checkMyDayPostgres(process.env.SAFE01_PG_BIN), true],
    ["TASK-01B tasks and duties (PGlite)", checkTasks],
    ["TASK-01B tasks and duties (PostgreSQL)", () => checkTasksPostgres(process.env.SAFE01_PG_BIN), true],
    ["CERT-01A certificates (PGlite)", checkCertificates],
    ["CERT-01A certificates (PostgreSQL)", () => checkCertificatesPostgres(process.env.SAFE01_PG_BIN), true],
    ["CERT-01B bulk certificates (PGlite)", checkCertificatesBulk],
    ["CERT-01B bulk certificates (PostgreSQL)", () => checkCertificatesBulkPostgres(process.env.SAFE01_PG_BIN), true],
    ["ATT-03B attendance schedule (PGlite)", checkAttendanceSchedule],
    ["ATT-03B attendance schedule (PostgreSQL)", () => checkAttendanceSchedulePostgres(process.env.SAFE01_PG_BIN), true],
    ["SET-01B policy versions (PGlite)", checkPolicyVersions],
    ["SET-01B policy versions (PostgreSQL)", () => checkPolicyVersionsPostgres(process.env.SAFE01_PG_BIN), true],
    ["OD-01A commitments (PGlite)", checkCommitments],
    ["OD-01A commitments (PostgreSQL)", () => checkCommitmentsPostgres(process.env.SAFE01_PG_BIN), true],
    ["OD-01B migration (PGlite)", checkCommitmentContinuity],
    ["OD-01B migration (PostgreSQL)", () => checkCommitmentContinuityPostgres(process.env.SAFE01_PG_BIN), true],
    ["ATT-04 attendance marks (PGlite)", checkAttendanceMarks],
    ["ATT-04 attendance marks (PostgreSQL)", () => checkAttendanceMarksPostgres(process.env.SAFE01_PG_BIN), true],
    ["ATT-05 attendance ledger (PGlite)", checkAttendanceLedger],
    ["ATT-05 attendance ledger (PostgreSQL)", () => checkAttendanceLedgerPostgres(process.env.SAFE01_PG_BIN), true],
    ["BUG-25 publications (PGlite)", () => checkPublications()],
    ["BUG-25 publications (PostgreSQL)", () => checkPublicationsPostgres(process.env.SAFE01_PG_BIN), true],
    ["BAT-01B rollover (PGlite)", () => checkRollover()],
    ["BAT-01B rollover (PostgreSQL)", () => checkRolloverPostgres(process.env.SAFE01_PG_BIN), true],
    ["BAT-01A records (PGlite)", () => checkBatches()],
    ["BAT-01A records (PostgreSQL)", () => checkBatchesPostgres(process.env.SAFE01_PG_BIN), true],
    ["SET-01A workspace (PGlite)", () => checkTermWorkspace()],
    ["SET-01A workspace (PostgreSQL)", () => checkTermWorkspacePostgres(process.env.SAFE01_PG_BIN), true],
    ["BUG-28 active terms (PGlite)", () => checkActiveTerms()],
    ["BUG-28 active terms (PostgreSQL)", () => checkActiveTermsPostgres(process.env.SAFE01_PG_BIN), true],
    ["ROM-01C maintenance (PGlite)", () => checkRoomMaintenance()],
    ["ROM-01C maintenance (PostgreSQL)", () => checkRoomMaintenancePostgres(process.env.SAFE01_PG_BIN), true],
    ["ROM-01B lifecycle (PGlite)", () => checkRoomLifecycle()],
    ["ROM-01B lifecycle (PostgreSQL)", () => checkRoomLifecyclePostgres(process.env.SAFE01_PG_BIN), true],
    ["ROM-01A rooms (PGlite)", () => checkRooms()],
    ["ROM-01A rooms (PostgreSQL)", () => checkRoomsPostgres(process.env.SAFE01_PG_BIN), true],
    ["T-01 isolation", checkIsolation],
    ["BUG-24 environment", checkDatabaseEnvironment],
    ["BUG-AUTO-MIGRATE institutional guard (PGlite)", () => checkAutoMigrate()],
    ["DEP-01A deployment files, settings and health (PGlite)", checkDeployment],
    ["DEP-01A deployment databases (PostgreSQL)", () => checkDeploymentPostgres(process.env.SAFE01_PG_BIN), true],
    ["DEP-01A build isolation", checkBuildIsolation],
    ["DEP-01B1 moving the data (PGlite to PostgreSQL)", () => checkMovePostgres(process.env.SAFE01_PG_BIN), true],
    ["BUG-LOG-PRIVACY errors, sign-in log and commands (PGlite)", checkLogPrivacy],
    ["BUG-LOG-PRIVACY errors, sign-in log and commands (PostgreSQL)", () => checkLogPrivacyPostgres(process.env.SAFE01_PG_BIN), true],
    ["BUG-UI-TEST-TARGET browser test isolation", checkUiTestTarget],
    ["T-02 PGlite recovery", checkRecovery],
    ["T-03 two-term history", () => checkHistory()],
    ["T-04 audit atomicity", () => checkAudit()],
    ["T-06 PostgreSQL", () => checkPostgres(process.env.SAFE01_PG_BIN), true],
    ["BUG-29 time zones (PGlite)", () => checkTimeZones()],
    ["BUG-29 time zones (PostgreSQL)", () => checkTimeZonesPostgres(process.env.SAFE01_PG_BIN), true],
    ["AUTH-02 accounts (PGlite)", () => checkAuth()],
    ["AUTH-02 accounts (PostgreSQL)", () => checkAuthPostgres(process.env.SAFE01_PG_BIN), true],
    ["BUG-48 cluster cleanup (PostgreSQL)", () => checkClusterCleanup(process.env.SAFE01_PG_BIN), true],
    ["BUG-26 reset keeps access (PGlite)", () => checkReset()],
    ["BUG-26 reset keeps access (PostgreSQL)", () => checkResetPostgres(process.env.SAFE01_PG_BIN), true],
    ["TCH-01 teacher records (PGlite)", () => checkTeachers()],
    ["TCH-01 teacher records (PostgreSQL)", () => checkTeachersPostgres(process.env.SAFE01_PG_BIN), true],
    ["BUG-27 blocked deletes (PGlite)", () => checkDeletes()],
    ["BUG-27 blocked deletes (PostgreSQL)", () => checkDeletesPostgres(process.env.SAFE01_PG_BIN), true],
  ];
  // Optional filters for focused runs, e.g. `npm run test:safety -- T-03 "GOV-01B extra-load"`.
  // A name that matches nothing fails: a run that checked nothing must never look like a pass (AUDIT-01 D3).
  const only = process.argv.slice(2);
  const unknown = only.filter((name) => !name.trim() || !groups.some(([label]) => label.startsWith(name)));
  if (unknown.length) throw new Error(`No safety group starts with: ${unknown.map((name) => JSON.stringify(name)).join(", ")}. Nothing was run.`);
  for (const [name, check, needsPostgres] of groups.filter(([label]) => !only.length || only.some((name) => label.startsWith(name)))) {
    // PostgreSQL needs explicitly configured client tools; without them it is pending, never "passed".
    if (needsPostgres && !process.env.SAFE01_PG_BIN) {
      console.log(`${name}: PENDING — set SAFE01_PG_BIN to a PostgreSQL bin directory (see docs/operations/DATABASE_RECOVERY.md)`);
      continue;
    }
    const results = await check();
    console.log(`${name}: passed`);
    for (const line of results) console.log(`  - ${line}`);
  }
  const after = metadataFingerprint(DEFAULT_PGLITE_DIR);
  console.log(before === after
    ? `Default PGlite directory metadata unchanged (${before === "absent" ? "absent" : "present"}); it was never opened.`
    : "NOTE: default PGlite directory metadata changed during the run. The harness never targets it; another process (for example a running dev server) may be writing.");
}

main().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1); });
