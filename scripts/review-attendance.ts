/** Student roster and attendance browser review on a disposable PostgreSQL database. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { chromium } from "playwright";
import { postgresChildEnv } from "./safety/app-env";
import { postgresDatabase, withHandle } from "./safety/database";
import { populateSpringFixture, populateSummerFixture } from "./safety/fixture";
import { withDisposableCluster } from "./safety/pg-cluster";
import { reviewSession, signedCookie } from "./ux-review";
import { workbookFixture } from "./verify-student-workbook";
import { readStudentWorkbook, writeStudentWorkbook } from "../src/lib/student-workbook";
import { dhakaToday } from "../src/lib/room-lifecycle";
import { todayIndex } from "../src/lib/teacher-routine-data";

const stu01b = process.argv.includes("--stu-01b");
const att03a = process.argv.includes("--att-03a");
const att03b = process.argv.includes("--att-03b");
const att05 = process.argv.includes("--att-05");
// RUT-05A: class changes by a coordinator, seen by the assigned teacher and a substitute.
// RUT-05B reuses that fixture: Find free, suggested times, the change notice and extra-load links.
// LEAVE-01A reuses the RUT-05A fixture (every class meets today) with leave types and four more accounts.
// LEAVE-01B reuses the LEAVE-01A fixture with one vacancy: attachments, the printed application, the month calendar and the teacher week.
// TASK-01A reuses the LEAVE-01A fixture (every class meets today, leave types, approver, coordinator, viewer): My day for each role.
// TASK-01B reuses the TASK-01A fixture: personal tasks, duties and My day for each role.
const task01b = process.argv.includes("--task-01b");
const task01a = process.argv.includes("--task-01a") || task01b;
const leave01b = process.argv.includes("--leave-01b");
const leave01a = process.argv.includes("--leave-01a") || leave01b || task01a;
const rut05b = process.argv.includes("--rut-05b");
const rut05a = process.argv.includes("--rut-05a") || rut05b || leave01a;
// ATT-05 reuses the ATT-04 completed/active term fixture on its own ports.
const att04 = process.argv.includes("--att-04") || att05;
// ATT-03A reuses the ATT-01 teacher and Today setup on its own ports.
const att01 = process.argv.includes("--att-01") || att03a || att03b;
const appPort = task01b ? 3250 : task01a ? 3240 : leave01b ? 3230 : leave01a ? 3220 : rut05b ? 3210 : rut05a ? 3200 : att05 ? 3190 : att04 ? 3180 : att03b ? 3170 : att03a ? 3160 : att01 ? 3150 : stu01b ? 3146 : 3134;
const controlPort = appPort + 1;
const origin = `http://localhost:${appPort}`;
const controlOrigin = `http://localhost:${controlPort}`;
const captures = ".tmp/stu-01b/browser";
const requireFromRepo = createRequire(import.meta.url);

async function main() {
  await withDisposableCluster(process.env.SAFE01_PG_BIN || "F:/AI/tools/pgsql-17.11/pgsql/bin", async cluster => {
    const target = await cluster.createDatabase("safe01_stu01a_browser");
    const database = postgresDatabase(target, () => cluster.dropDatabase(target));
    const session = reviewSession();
    const { group, emptyGroup, matchedSession, archivedTerm } = await withHandle(database, async handle => {
      await database.migrate(handle);
      const summer = await populateSummerFixture(handle.db);
      await handle.client.query("insert into auth_session(id,expires_at,token,user_id) values('stu01a-review',now()+interval '1 day',$1,'synthetic-auth-user')", [session.token]);
      const group = Number((await handle.client.query<{ teaching_group_id: number }>(
        "select teaching_group_id from attendance_sessions order by id limit 1",
      )).rows[0].teaching_group_id);
      if (att04) {
        const spring = await populateSpringFixture(handle.db, summer);
        await handle.client.query(`with session as (
          insert into attendance_sessions(term_id, teaching_group_id, class_date, phase, start_minutes, end_minutes)
          values ($1, $2, '2027-02-06', 'final', 600, 660) returning id
        ) insert into attendance_records(session_id, student_id, status) select id, $3, 'absent' from session`,
        [spring.termId, spring.mergedGroupId, summer.studentIds[0]]);
        if (att05) {
          const [teacherA] = summer.teacherIds, [one, , visiting] = summer.studentIds;
          await handle.client.query(`with session as (
            insert into attendance_sessions(term_id, teaching_group_id, teacher_id, class_date, phase, start_minutes, end_minutes, status, submitted_at, submitted_by_user_id)
            values ($1, $2, $3, '2027-01-16', 'midterm', 630, 705, 'submitted', now(), $6) returning id
          ) insert into attendance_records(session_id, student_id, status) select id, $4::integer, 'present' from session
            union all select id, $5::integer, 'excused' from session`, [spring.termId, spring.mergedGroupId, teacherA, one, visiting, summer.adminUserId]);
          await handle.client.query(`with session as (
            insert into attendance_sessions(term_id, teaching_group_id, teacher_id, class_date, phase, start_minutes, end_minutes, status, void_reason, voided_at, voided_by_user_id, submitted_at, submitted_by_user_id)
            values ($1, $2, $3, '2027-01-23', 'midterm', 630, 705, 'voided', 'Synthetic duplicate entry', now(), $5, now(), $5) returning id
          ) insert into attendance_records(session_id, student_id, status) select id, $4, 'present' from session`,
          [spring.termId, spring.mergedGroupId, teacherA, one, summer.adminUserId]);
        }
        return { group: spring.mergedGroupId, archivedTerm: summer.termId, emptyGroup: 0, matchedSession: 0 };
      }
      const emptyGroup = Number((await handle.client.query<{ id: number }>(
        "insert into teaching_groups(term_id, course_id) select term_id, course_id from teaching_groups where id = $1 returning id", [group],
      )).rows[0].id);
      let matchedSession = 0;
      if (rut05a) {
        // Every class meets today; the term and a teaching calendar run two more weeks; SYA and SYB (not on the theory group) can sign in.
        const date = dhakaToday(), end = daysAfter(date, 14);
        await handle.client.query("update academic_terms set end_date = $1 where status = 'active'", [end]);
        await handle.client.query("update meetings set day_of_week = $1", [todayIndex(new Date())]);
        await handle.client.query("insert into term_calendars(term_id, teaching_start, teaching_end, teaching_source) select id, '2026-06-07'::date, $1::date, 'Synthetic calendar' from academic_terms where status = 'active'", [end]);
        rutLabRoom = Number((await handle.client.query<{ id: number }>("select id from rooms where code = 'SX-406'")).rows[0].id);
        await handle.client.query("update portal_users set status = 'active' where email = 'teacher-a@example.invalid'");
        await handle.client.query(`with b as (insert into portal_users(email, display_name, teacher_id, status, created_at, updated_at)
            select 'teacher-b@example.invalid', 'Synthetic Teacher B', id, 'active', now(), now() from teachers where short_code = 'SYB' returning id)
          insert into role_assignments(user_id, role, granted_by_user_id, active_from, granted_at)
            select b.id, 'teacher', (select id from portal_users where email = 'admin@example.invalid'), '2026-05-02', now() from b`);
        await handle.client.query(`insert into auth_user(id,name,email,email_verified,created_at,updated_at) values
          ('att01-teacher','Synthetic Teacher A','teacher-a@example.invalid',true,now(),now()), ('rut05a-substitute','Synthetic Teacher B','teacher-b@example.invalid',true,now(),now())`);
        await handle.client.query("insert into auth_session(id,expires_at,token,user_id) values('att01-teacher',now()+interval '1 day',$1,'att01-teacher'), ('rut05a-substitute',now()+interval '1 day',$2,'rut05a-substitute')",
          [session.teacherToken, session.approverToken]);
        // RUT-05B: SYB above the extra-load threshold, so the covered class can be recorded as extra load.
        if (rut05b) await handle.client.query("update workload_allocations set units = '16.00' where teacher_id = (select id from teachers where short_code = 'SYB') and teaching_group_id is not null");
        // LEAVE-01A: two CSE leave types, and an approver, a routine coordinator and a viewer who can sign in.
        if (leave01a) {
          await handle.client.query(`with t as (insert into leave_types(department_id, name, half_days) select id, 'Casual leave', true from departments where code = 'CSE' returning id)
            insert into leave_allowances(leave_type_id, year, days, set_by_user_id) select id, $1, 10.0, (select id from portal_users where email = 'admin@example.invalid') from t`, [Number(date.slice(0, 4))]);
          await handle.client.query(`with t as (insert into leave_types(department_id, name, half_days) select id, 'Medical leave', false from departments where code = 'CSE' returning id)
            insert into leave_allowances(leave_type_id, year, days, set_by_user_id) select id, $1, null, (select id from portal_users where email = 'admin@example.invalid') from t`, [Number(date.slice(0, 4))]);
          for (const [who, role] of [["approver", "department_approver"], ["coordinator", "routine_coordinator"], ["viewer", "read_only_viewer"]] as const) {
            const token = randomBytes(24).toString("base64url");
            leaveCookies[who] = signedCookie(session.secret, token);
            await handle.client.query(`with u as (insert into portal_users(email, display_name, status, created_at, updated_at) values ($1, $2, 'active', now(), now()) returning id)
              insert into role_assignments(user_id, role, department_id, granted_by_user_id, active_from, granted_at)
              select u.id, $3, (select id from departments where code = 'CSE'), (select id from portal_users where email = 'admin@example.invalid'), '2026-05-02', now() from u`, [`${who}@example.invalid`, `Synthetic ${who}`, role]);
            await handle.client.query("insert into auth_user(id,name,email,email_verified,created_at,updated_at) values($1,$2,$3,true,now(),now())", [`leave-${who}`, `Synthetic ${who}`, `${who}@example.invalid`]);
            await handle.client.query("insert into auth_session(id,expires_at,token,user_id) values($1,now()+interval '1 day',$2,$1)", [`leave-${who}`, token]);
          }
          leaveCookies.teacher = session.teacherCookie; leaveCookies.admin = session.cookie;
          // TASK-01A: SYA has approved leave a week from today (its classes not arranged) and a pending application after it.
          if (task01a) await handle.client.query(`insert into leave_requests(teacher_id, department_id, leave_type_id, first_date, last_date, days, reason, status, applicant_user_id, recorded_by_user_id, decided_by_user_id, decided_at)
            select t.id, d.id, lt.id, x.first::date, x.first::date, 1, 'Synthetic private reason', x.status, u.id, u.id, case when x.status = 'approved' then a.id end, case when x.status = 'approved' then now() end
            from teachers t, departments d, leave_types lt, portal_users u, portal_users a, (values ($1, 'approved'), ($2, 'pending')) as x(first, status)
            where t.short_code = 'SYA' and d.code = 'CSE' and lt.name = 'Casual leave' and u.email = 'teacher-a@example.invalid' and a.email = 'approver@example.invalid'`, [daysAfter(date, 7), daysAfter(date, 9)]);
          if (leave01b) vacancyTeacher = Number((await handle.client.query<{ id: number }>("insert into teachers(short_code, full_name, status, employment_type) values ('VAC-01B', 'Synthetic vacancy', 'vacancy', null) returning id")).rows[0].id);
        }
      }
      if (att01) {
        const now = new Date();
        const date = dhakaToday(now);
        await handle.client.query("update academic_terms set end_date = $1 where status = 'active'", [date]);
        await handle.client.query("update meetings set day_of_week = $1", [todayIndex(now)]);
        matchedSession = (await handle.client.query<{ id: number }>(
          "update attendance_sessions set class_date = $1 where teaching_group_id = $2 returning id", [date, group])).rows[0].id;
        await handle.client.query(
          "insert into attendance_sessions(term_id, teaching_group_id, class_date, phase) select term_id, teaching_group_id, class_date, 'final' from attendance_sessions where id = $1",
          [matchedSession],
        );
        // ATT-03A submits the second session, so give it the roll-call records the app's create action would write.
        if (att03a) await handle.client.query(
          `insert into attendance_records(session_id, student_id, status)
             select (select max(id) from attendance_sessions), student_id, 'absent' from attendance_records where session_id = $1`,
          [matchedSession],
        );
        // ATT-03B: a calendar with a holiday on last week's class day and a recorded midterm period.
        if (att03b) {
          await handle.client.query("insert into term_calendars(term_id, teaching_start, teaching_end, teaching_source) select id, '2026-06-07'::date, $1::date, 'Synthetic calendar' from academic_terms where status = 'active'", [date]);
          await handle.client.query("insert into term_calendar_entries(term_id, kind, title, start_date, end_date, regular_classes, source) select id, 'public_holiday', 'Synthetic holiday', $1::date, $1::date, null, 'Synthetic calendar' from academic_terms where status = 'active' union all select id, 'midterm', 'Synthetic midterms', '2026-08-01'::date, '2026-08-08'::date, 'suspended', 'Synthetic calendar' from academic_terms where status = 'active'", [weekBefore(date)]);
        }
        await handle.client.query(
          "insert into auth_user(id,name,email,email_verified,created_at,updated_at) values('att01-teacher','Synthetic Teacher A','teacher-a@example.invalid',true,now(),now())",
        );
        await handle.client.query(
          "insert into auth_session(id,expires_at,token,user_id) values('att01-teacher',now()+interval '1 day',$1,'att01-teacher')",
          [session.teacherToken],
        );
      }
      return { group, emptyGroup, matchedSession, archivedTerm: 0 };
    });
    const control = createServer((request, response) => {
      const leaveRoute = leave01a ? /^\/as\/(\w+)\?to=(.+)$/.exec(request.url ?? "") : null;
      if (leaveRoute && leaveCookies[leaveRoute[1]]) {
        response.writeHead(302, { "Set-Cookie": `better-auth.session_token=${leaveCookies[leaveRoute[1]]}; Path=/; HttpOnly; SameSite=Lax`, Location: `${origin}${decodeURIComponent(leaveRoute[2])}` }).end();
        return;
      }
      if (request.url === "/sign-in" || (att04 && request.url === "/completed") || ((att01 || rut05a) && request.url === "/teacher") || (rut05a && request.url === "/substitute")) {
        const teacher = request.url === "/teacher", substitute = request.url === "/substitute";
        response.writeHead(302, {
          "Set-Cookie": `better-auth.session_token=${substitute ? session.approverCookie : teacher ? session.teacherCookie : session.cookie}; Path=/; HttpOnly; SameSite=Lax`,
          Location: request.url === "/completed" ? `${origin}/terms/${archivedTerm}` : rut05a && !teacher && !substitute ? `${origin}/routine/changes` : `${origin}/attendance${att01 || rut05a ? "" : `?group=${group}`}`,
        }).end();
        return;
      }
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
        .end(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Attendance review</title><h1>Synthetic attendance review</h1>
          <p><a href="/sign-in">Open Attendance as administrator</a></p>${att01 ? '<p><a href="/teacher">Open Attendance as teacher</a></p>' : ""}
          ${att04 ? '<p><a href="/completed">Open completed term as administrator</a></p>' : ""}`);
    });
    await new Promise<void>((resolve, reject) => {
      control.once("error", reject);
      control.listen(controlPort, "127.0.0.1", resolve);
    });
    const env: NodeJS.ProcessEnv = { ...postgresChildEnv(target), NODE_ENV: "production", BETTER_AUTH_URL: origin,
      BETTER_AUTH_SECRET: session.secret, GOOGLE_CLIENT_ID: "synthetic.example.test", GOOGLE_CLIENT_SECRET: "synthetic-only" };
    const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(appPort), "--hostname", "127.0.0.1"],
      { env, stdio: "inherit", windowsHide: true });
    const exited = new Promise(resolve => server.once("exit", resolve));
    try {
      const deadline = Date.now() + 30000;
      let ready = false;
      while (!ready && server.exitCode === null && Date.now() < deadline) {
        try { ready = (await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(2000) })).ok; } catch {}
        if (!ready) await new Promise(resolve => setTimeout(resolve, 200));
      }
      assert.ok(ready, "Synthetic preview did not start.");
      console.log(`Student roster synthetic review: ${controlOrigin}/sign-in`);
      if (process.argv.includes("--check") && task01b) await checkTasksReview();
      else if (process.argv.includes("--check") && task01a) await checkMyDayReview();
      else if (process.argv.includes("--check") && leave01b) await checkLeaveFilesReview();
      else if (process.argv.includes("--check") && leave01a) await checkLeaveReview();
      else if (process.argv.includes("--check") && rut05b) await checkFreeSearchReview();
      else if (process.argv.includes("--check") && rut05a) await checkClassChangeReview();
      else if (process.argv.includes("--check") && att05) await checkLedger(group);
      else if (process.argv.includes("--check") && att04) await checkMarks();
      else if (process.argv.includes("--check") && att03b) await checkSchedule(group);
      else if (process.argv.includes("--check") && att03a) await checkLifecycle(group, matchedSession);
      else if (process.argv.includes("--check") && att01) await checkSelection(group, emptyGroup, matchedSession);
      if (process.argv.includes("--check") && !att01 && !att04 && !rut05a) await checkBrowser(emptyGroup, async () => {
        await withHandle(database, async handle => {
          await handle.client.query(`with added as (
              insert into students(student_code, full_name)
              select 'PAGE-' || lpad(n::text, 3, '0'), repeat('Long Synthetic Student Name ', 6) || n
              from generate_series(1, 57) n returning id
            ) insert into course_enrollments(student_id, term_id, teaching_group_id, audience_type)
              select added.id, teaching_groups.term_id, teaching_groups.id, 'merged'
              from added cross join teaching_groups where teaching_groups.id = $1`, [group]);
        });
      });
      if (process.argv.includes("--serve")) await exited;
    } finally {
      if (server.exitCode === null) server.kill();
      await exited;
      control.close();
      await database.dispose();
    }
  });
}

async function checkMarks() {
  const output = ".tmp/att-04/browser";
  await mkdir(output, { recursive: true });
  const browser = await chromium.launch({ channel: "msedge" });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    async function capture(name: string) {
      for (const width of [1440, 390, 320]) {
        await page.setViewportSize({ width, height: 900 });
        await page.addScriptTag({ path: requireFromRepo.resolve("axe-core/axe.min.js") });
        const violations = await page.evaluate(async () => {
          const { axe } = window as unknown as { axe: { run: (node: Document, options: unknown) => Promise<{ violations: Array<{ id: string; nodes: Array<{ target: string[] }> }> }> } };
          const result = await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa"] });
          return result.violations.map(row => ({ id: row.id, targets: row.nodes.map(node => node.target) }));
        });
        assert.deepEqual(violations, [], `Accessibility at ${name}, ${width}px`);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `Overflow at ${name}, ${width}px`);
        await page.screenshot({ path: `${output}/${name}-${width}.png`, fullPage: true });
      }
    }
    await page.goto(`${controlOrigin}/sign-in`);
    await page.getByRole("link", { name: "Attendance marks", exact: true }).click();
    await page.getByRole("heading", { name: "Semester attendance marks" }).waitFor();
    await page.getByText("5.00 / 10", { exact: true }).waitFor();
    await capture("semester");
    await page.getByRole("link", { name: "Midterm", exact: true }).click();
    await page.getByRole("heading", { name: "Midterm attendance marks" }).waitFor();
    await page.getByText("10.00 / 10", { exact: true }).first().waitFor();
    await capture("midterm");
    const final = page.getByRole("link", { name: "Final", exact: true });
    await final.focus();
    await final.press("Enter");
    await page.getByRole("heading", { name: "Final attendance marks" }).waitFor();
    assert.equal(await page.getByRole("link", { name: "Final", exact: true }).getAttribute("aria-current"), "page");
    await page.getByText("No eligible sessions", { exact: true }).waitFor();
    await capture("final");
    await page.getByRole("link", { name: "Synthetic Student One" }).click();
    await page.getByRole("heading", { name: "Dated sessions" }).waitFor();
    await page.getByText("+1 eligible", { exact: true }).waitFor();
    await capture("student");
    await page.getByRole("link", { name: "Back to final marks" }).click();
    await page.getByRole("heading", { name: "Final attendance marks" }).waitFor();
    await page.getByRole("link", { name: "Back to attendance and roll-call" }).click();
    await page.getByRole("heading", { name: "Take attendance" }).waitFor();

    await page.goto(`${controlOrigin}/completed`);
    await page.getByRole("link", { name: "Attendance marks", exact: true }).click();
    await page.getByRole("heading", { name: "Choose a class group" }).waitFor();
    await page.getByRole("link", { name: /Marks for SYN-4101/ }).click();
    await page.getByRole("heading", { name: "Semester attendance marks" }).waitFor();
    await page.getByText(/Version 1 effective.*evaluated/).waitFor();
    await capture("completed");
    await page.goto(`${origin}/settings#policy`);
    await page.getByText(/Round the mark to two decimals and the percentage separately to one decimal/).waitFor();
    console.log(`ATT-04 compiled browser review passed. Captures in ${output}.`);
  } finally { await browser.close(); }
}

async function checkLedger(group: number) {
  const output = ".tmp/att-05/browser";
  await mkdir(output, { recursive: true });
  const browser = await chromium.launch({ channel: "msedge" });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    async function capture(name: string) {
      for (const width of [1440, 390, 320]) {
        await page.setViewportSize({ width, height: 900 });
        await page.addScriptTag({ path: requireFromRepo.resolve("axe-core/axe.min.js") });
        const violations = await page.evaluate(async () => {
          const { axe } = window as unknown as { axe: { run: (node: Document, options: unknown) => Promise<{ violations: Array<{ id: string; nodes: Array<{ target: string[] }> }> }> } };
          const result = await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa"] });
          return result.violations.map(row => ({ id: row.id, targets: row.nodes.map(node => node.target) }));
        });
        assert.deepEqual(violations, [], `Accessibility at ${name}, ${width}px`);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `Overflow at ${name}, ${width}px`);
        await page.screenshot({ path: `${output}/${name}-${width}.png`, fullPage: true });
      }
      await page.setViewportSize({ width: 1440, height: 900 });
    }
    const summaryValue = (label: string) => page.getByLabel("Summary for this view")
      .locator("div", { has: page.getByText(label, { exact: true }) }).locator("dd").first();

    await page.goto(`${controlOrigin}/sign-in`);
    const entry = page.getByRole("link", { name: "Attendance ledger", exact: true });
    await entry.focus();
    await entry.press("Enter");
    await page.getByRole("heading", { name: "Attendance ledger", exact: true }).waitFor();
    const term = await page.evaluate(() => new URL(location.href).searchParams.get("term"));
    assert.equal(await summaryValue("Classes held").textContent(), "3");
    assert.equal(await summaryValue("Attendance").textContent(), "75.0%");
    await page.getByText("1 voided session is listed and excluded from totals.", { exact: false }).waitFor();
    await page.getByText("Synthetic duplicate entry", { exact: false }).waitFor();
    assert.equal(await page.getByRole("link", { name: /^Open session on/ }).count(), 3, "every non-voided session opens its roll-call");
    await capture("sessions");

    // Screen, CSV and print agree for the same query.
    const response = await page.request.get(`${origin}/attendance/ledger/export?term=${term}&group=${group}`);
    assert.equal(response.headers()["cache-control"], "private, no-store, max-age=0");
    const csv = await response.text();
    assert.ok(csv.includes('"Total","","","","","2","1","1","1","","75.0","3 classes held",""'), csv);
    assert.ok(!/phone|\+000/i.test(csv), "no contact fields in the export");

    await page.getByLabel("Phase").selectOption("final");
    await page.getByRole("button", { name: "Apply filters" }).click();
    await page.waitForURL(/phase=final/);
    assert.equal(await summaryValue("Classes held").textContent(), "1");
    await page.getByText(/Final · All teachers/).waitFor();
    await page.getByRole("navigation", { name: "Ledger view" }).getByRole("link", { name: "Students" }).click();
    await page.waitForURL(/view=students/);
    assert.match(page.url(), /phase=final/, "changing tabs keeps the filters");
    await page.getByRole("region", { name: "Student by session matrix" }).waitFor();
    await page.getByRole("link", { name: "Clear filters" }).click();
    await page.getByRole("cell", { name: "2 / 3" }).waitFor();
    assert.equal(await page.getByLabel("Phase").inputValue(), "all", "Clear filters resets the form");
    await capture("students");
    await page.getByRole("link", { name: "Synthetic Student One" }).click();
    await page.getByRole("heading", { name: "Dated sessions" }).waitFor();
    await page.goBack();

    await page.getByRole("link", { name: "Print matrix" }).click();
    await page.getByRole("heading", { name: "Printable student matrix" }).waitFor();
    await page.emulateMedia({ media: "print" });
    await page.pdf({ path: `${output}/matrix.pdf`, preferCSSPageSize: true });
    await page.emulateMedia({ media: "screen" });
    await page.getByRole("link", { name: "Back to attendance ledger" }).click();
    await page.getByRole("navigation", { name: "Ledger view" }).getByRole("link", { name: "Sessions" }).click();
    await page.getByRole("link", { name: "Print ledger" }).click();
    await page.getByRole("heading", { name: "Printable attendance ledger" }).waitFor();
    await page.getByText("Total · 3 classes held").waitFor();
    await page.emulateMedia({ media: "print" });
    await page.pdf({ path: `${output}/sessions.pdf`, preferCSSPageSize: true });
    await page.emulateMedia({ media: "screen" });

    await page.goto(`${controlOrigin}/completed`);
    await page.getByRole("link", { name: "Attendance marks", exact: true }).click();
    await page.getByRole("link", { name: /Ledger for SYN-4101/ }).click();
    await page.getByText("Completed term · read-only").waitFor();
    assert.equal(await page.getByRole("link", { name: /^Open session on/ }).count(), 0, "completed terms are read-only");
    await capture("completed");
    console.log(`ATT-05 compiled browser review passed. Captures and PDFs in ${output}.`);
  } finally { await browser.close(); }
}

async function checkSelection(group: number, emptyGroup: number, matchedSession: number) {
  const output = ".tmp/att-01/browser";
  await mkdir(output, { recursive: true });
  const browser = await chromium.launch({ channel: "msedge" });
  try {
    const teacher = await browser.newPage({ viewport: { width: 320, height: 900 } });
    await teacher.goto(`${controlOrigin}/teacher`);
    await teacher.getByRole("heading", { name: "My classes", exact: true }).waitFor();
    const rollCall = teacher.getByRole("link", { name: /Open roll-call for SYN-4101/ });
    await rollCall.focus();
    await rollCall.press("Enter");
    await teacher.getByRole("region", { name: "Take attendance" }).waitFor();
    await teacher.waitForFunction(() => document.activeElement?.id === "roll-call");
    await teacher.waitForFunction(() => {
      const heading = document.getElementById("roll-call-heading")?.getBoundingClientRect();
      const topBar = document.querySelector("header.sticky")?.getBoundingClientRect();
      return heading && topBar && heading.top >= topBar.bottom && heading.bottom <= innerHeight;
    });
    assert.equal(new URL(teacher.url()).searchParams.get("session"), String(matchedSession));
    await teacher.getByRole("button", { pressed: true, name: /midterm.*9:00/ }).waitFor();
    await teacher.getByRole("radiogroup", { name: "Attendance for Synthetic Visiting Student" }).waitFor();
    assert.equal(await teacher.getByRole("link", { name: "Manage roster" }).count(), 0);
    assert.equal(await teacher.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await teacher.screenshot({ path: `${output}/teacher-roll-call-320.png`, fullPage: true });
    await teacher.getByRole("link", { name: "Printable roll-call", exact: true }).click();
    await teacher.getByRole("heading", { name: "Roll-call", exact: true }).waitFor();
    await teacher.getByText("Synthetic Visiting Student", { exact: true }).waitFor();
    await teacher.getByRole("link", { name: "Back to attendance", exact: true }).click();
    await teacher.waitForURL(url => url.pathname === "/attendance" && url.searchParams.get("group") === String(group));
    await teacher.goto(`${origin}/attendance?group=${emptyGroup}`);
    await teacher.getByText("This attendance link is unavailable.", { exact: false }).waitFor();
    assert.equal(await teacher.getByRole("region", { name: "Take attendance" }).count(), 0);
    await teacher.goto(`${origin}/attendance`);
    await teacher.getByRole("link", { name: /Start roll-call for SYN-4102/ }).click();
    await teacher.getByText("Routine class today", { exact: false }).waitFor();
    assert.equal(await teacher.locator('input[name="classDate"]').inputValue(), dhakaToday(), "ATT-03B: the Today slot prefills the form");

    const admin = await browser.newPage();
    await admin.goto(`${controlOrigin}/sign-in`);
    await admin.getByRole("heading", { name: "Find a course", exact: true }).waitFor();
    await admin.getByLabel("Department", { exact: true }).selectOption({ label: "CSE" });
    await admin.getByLabel("Stream", { exact: true }).selectOption("hsc");
    await admin.getByLabel("Batch", { exact: true }).selectOption({ label: "HSC-22B · Semester 7" });
    const merged = admin.getByRole("link", { name: /Open group for SYN-4101.*HSC-22B.*DIP-22B.*EEE-22B/ });
    await merged.click();
    await admin.waitForURL(url => url.searchParams.get("group") === String(group));
    await admin.reload();
    await admin.getByRole("link", { name: "Change group" }).click();
    await admin.getByLabel("Stream", { exact: true }).selectOption("diploma");
    await admin.waitForURL(url => url.searchParams.get("stream") === "diploma" && !url.searchParams.has("group"));
    const diplomaFinder = admin.url();
    await merged.click();
    await admin.waitForURL(url => url.searchParams.get("group") === String(group));
    await admin.goBack();
    await merged.waitFor();
    assert.equal(await admin.getByLabel("Stream", { exact: true }).inputValue(), "diploma");
    await admin.goForward();
    await admin.getByRole("link", { name: "Manage roster" }).waitFor();
    await admin.getByRole("link", { name: "Manage roster" }).click();
    await admin.getByRole("heading", { name: "Manage roster", exact: true }).waitFor();
    await admin.getByRole("link", { name: "Back to attendance" }).click();
    await admin.waitForURL(url => url.pathname === "/attendance" && url.searchParams.get("group") === String(group));
    await admin.goto(`${origin}/attendance?group=${emptyGroup}&session=${matchedSession}`);
    await admin.getByText("This attendance session or routine slot is unavailable.", { exact: false }).waitFor();
    assert.equal(await admin.getByRole("button", { name: "Save", exact: true }).count(), 0);
    await admin.goto(`${origin}/attendance?group=${group}&session=2147483647`);
    await admin.getByText("This attendance session or routine slot is unavailable.", { exact: false }).waitFor();
    assert.equal(await admin.getByRole("button", { name: "Save", exact: true }).count(), 0);
    await admin.goto(`${origin}/attendance?group=${group}&group=${emptyGroup}`);
    await admin.getByText("This attendance link is unavailable.", { exact: false }).waitFor();
    assert.equal(await admin.getByRole("region", { name: "Take attendance" }).count(), 0);
    await admin.goto(diplomaFinder);
    await merged.waitFor();
    await admin.addScriptTag({ path: requireFromRepo.resolve("axe-core/axe.min.js") });
    for (const width of [1440, 390, 320]) {
      await admin.setViewportSize({ width, height: 900 });
      assert.equal(await admin.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      const violations = await admin.evaluate(async () => {
        const axe = (window as Window & { axe?: { run: (node: Document, options: unknown) => Promise<{ violations: Array<{ id: string }> }> } }).axe!;
        return (await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa"] })).violations.map(item => item.id);
      });
      assert.deepEqual(violations, [], `Find a course accessibility at ${width}px`);
      await admin.screenshot({ path: `${output}/course-finder-${width}.png`, fullPage: true });
    }
    console.log("ATT-01 Edge checks passed: teacher routine, exact session, unmatched slot, merged cascade, history, refused URLs and responsive layout.");
  } finally {
    await browser.close();
  }
}

async function checkBrowser(emptyGroup: number, addPrintRoster: () => Promise<void>) {
  await mkdir(captures, { recursive: true });
  const browser = await chromium.launch({ channel: "msedge" });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(`${controlOrigin}/sign-in`);
    const attendanceUrl = page.url();
    await page.getByRole("link", { name: "Manage roster" }).click();
    await page.waitForURL(url => url.pathname === "/attendance/roster");
    const rosterUrl = page.url();
    const picker = page.getByLabel("CSV or Excel file");
    await picker.focus();
    assert.equal(await picker.evaluate(el => document.activeElement === el), true);
    async function upload(text: string) {
      await picker.setInputFiles({ name: "synthetic.csv", mimeType: "text/csv", buffer: Buffer.from(text) });
      await page.getByRole("button", { name: "Preview import", exact: true }).click();
    }
    const header = "Student ID,Student Name\n";
    const row = "000-STU-REVIEW,Synthetic Browser Student";
    await upload(header + row + "\n\nINVALID,\n" + row);
    const review = page.locator("#import-students");
    await review.getByText(/Preview ready/).waitFor();
    await review.getByText(/Line 4 · Failed/i).waitFor();
    await review.getByText(/Line 5 · Skipped/i).waitFor();
    assert.equal(await page.getByText("Synthetic Browser Student", { exact: true }).count(), 0, "preview is write-free");
    await page.getByRole("button", { name: "Import 1 eligible row" }).click();
    await review.getByRole("heading", { name: "Receipt" }).waitFor();
    await page.getByText("Synthetic Browser Student", { exact: true }).waitFor();
    async function checkResponsive(prefix: string) {
      for (const width of [1440, 390, 320]) {
        await page.setViewportSize({ width, height: 1000 });
        await page.addScriptTag({ path: requireFromRepo.resolve("axe-core/axe.min.js") });
        const violations = await page.evaluate(async () => {
          const axe = (window as Window & { axe?: { run: (node: Document, options: unknown) => Promise<{ violations: Array<{ id: string }> }> } }).axe!;
          return (await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa"] })).violations.map(item => item.id);
        });
        assert.deepEqual(violations, [], `Accessibility at ${prefix} ${width}px`);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `Overflow at ${prefix} ${width}px`);
        await page.screenshot({ path: `${captures}/${prefix}-${width}.png`, fullPage: true });
      }
    }
    await checkResponsive("roster-receipt");
    const workbook = workbookFixture("000-WORKBOOK-REVIEW");
    await picker.setInputFiles({ name: "synthetic.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: workbook });
    const selector = page.getByLabel("Worksheet");
    await selector.waitFor();
    assert.equal(await selector.locator("option").count(), 3, "hidden sheet omitted");
    await selector.selectOption({ label: "Students" });
    await page.getByRole("button", { name: "Preview import", exact: true }).click();
    await review.getByText(/Row 8 · Failed/i).waitFor();
    assert.equal(await page.getByText("Synthetic Workbook Student", { exact: true }).count(), 0);
    await selector.selectOption({ label: "Other group" });
    assert.equal(await review.getByRole("button", { name: /eligible row/ }).count(), 0);
    await page.getByRole("button", { name: "Preview import", exact: true }).click();
    await review.getByText(/Row 8 · Failed/i).waitFor();
    await page.getByRole("button", { name: "Import 1 eligible row" }).click();
    await review.getByRole("heading", { name: "Receipt" }).waitFor();
    await page.getByText("Synthetic Workbook Student", { exact: true }).waitFor();
    await checkResponsive("excel-receipt");
    const csvHref = (await page.getByRole("link", { name: "Download CSV", exact: true }).getAttribute("href"))!;
    const excelHref = (await page.getByRole("link", { name: "Download Excel", exact: true }).getAttribute("href"))!;
    const printHref = (await page.getByRole("link", { name: "Printable roll-call", exact: true }).getAttribute("href"))!;
    const [download] = await Promise.all([
      page.waitForEvent("download"), page.getByRole("link", { name: "Download Excel", exact: true }).click(),
    ]);
    assert.match(download.suggestedFilename(), /roster-term-\d+-group-\d+\.xlsx/);
    await page.getByRole("status").filter({ hasText: "Excel roster ready." }).waitFor();
    const csvUrl = new URL(csvHref, origin);
    await page.route(csvUrl.href, route => route.fulfill({ status: 409, json: { error: "The academic term changed. Reopen Attendance and try again." } }));
    await page.getByRole("link", { name: "Download CSV", exact: true }).click();
    await page.getByRole("status").filter({ hasText: "The academic term changed." }).waitFor();
    assert.equal(page.url(), rosterUrl);
    await page.unroute(csvUrl.href);
    const csvResponse = await page.request.get(new URL(csvHref, origin).href);
    assert.equal(csvResponse.status(), 200);
    assert.match(csvResponse.headers()["cache-control"], /private.*no-store/);
    const csvText = await csvResponse.text();
    assert.match(csvText, /"000-WORKBOOK-REVIEW","Synthetic Workbook Student","external"/);
    const excelResponse = await page.request.get(new URL(excelHref, origin).href);
    assert.equal(excelResponse.status(), 200);
    assert.match(excelResponse.headers()["content-disposition"], /roster-term-\d+-group-\d+\.xlsx/);
    const excelRows = (await readStudentWorkbook(await excelResponse.body())).selected!.rows
      .map(row => row.cells.map(cell => "text" in cell ? cell.text : null));
    assert.deepEqual(excelRows, csvText.trim().split("\r\n").slice(1).map(line => line.slice(1, -1).split('","')));
    const printResponse = await page.goto(new URL(printHref, origin).href);
    assert.match(printResponse?.headers()["cache-control"] ?? "", /private.*no-store/);
    await page.getByRole("button", { name: "Print roll-call" }).waitFor();
    assert.deepEqual(await page.locator("tbody tr td:nth-child(1)").allTextContents(), excelRows.map(row => row[0]));
    assert.ok((await page.locator("tbody tr td:nth-child(4)").allTextContents()).every(value => value === ""));
    await page.pdf({ path: `${captures}/roll-call-a4.pdf`, preferCSSPageSize: true });
    await checkResponsive("roll-call");
    const anonymousDownload = await browser.newContext();
    try { assert.equal((await anonymousDownload.request.get(new URL(excelHref, origin).href)).status(), 401); }
    finally { await anonymousDownload.close(); }
    const emptyPrint = new URL(printHref, origin);
    emptyPrint.searchParams.set("group", String(emptyGroup));
    await page.goto(emptyPrint.href);
    await page.getByText("This group has no active roster members.").waitFor();
    assert.equal(await page.getByRole("button", { name: "Print roll-call" }).count(), 0);
    const emptyCsv = new URL(csvHref, origin);
    emptyCsv.searchParams.set("group", String(emptyGroup));
    assert.match((await (await page.request.get(emptyCsv.href)).text()).trim(), /^"Student ID","Student Name","Audience Type"$/);
    await page.goto(new URL(printHref, origin).href);
    await page.getByRole("link", { name: "Back to roster" }).click();
    await page.waitForURL(url => url.pathname === "/attendance/roster");
    await upload(header + row);
    await review.getByText(/Enrollment already matches/).waitFor();
    assert.equal(await page.getByRole("button", { name: /eligible row/ }).count(), 0);
    await page.goto(`${origin}/students`);
    const sampleHref = (await page.getByRole("link", { name: "Excel sample" }).getAttribute("href"))!;
    const sampleResponse = await page.request.get(new URL(sampleHref, origin).href);
    assert.equal(sampleResponse.status(), 200);
    assert.deepEqual((await readStudentWorkbook(await sampleResponse.body())).selected!.headings, ["Student ID", "Student Name", "Department"]);
    await picker.setInputFiles({ name: "directory.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: Buffer.from(writeStudentWorkbook([["Student ID", "Student Name"], ["000-DIRECTORY-WORKBOOK", "Synthetic Directory Workbook"]])) });
    await page.getByRole("button", { name: "Preview import", exact: true }).click();
    await review.getByText(/Row 2 · Created/i).waitFor();
    await review.getByRole("button", { name: "Import 1 eligible row" }).click();
    await review.getByRole("heading", { name: "Receipt" }).waitFor();
    await page.getByLabel("Student ID or name").fill("000-STU-REVIEW");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.getByRole("link", { name: "Synthetic Browser Student" }).waitFor();
    await checkResponsive("directory");
    await page.getByRole("link", { name: "Synthetic Browser Student" }).click();
    assert.equal(await page.getByLabel("Student ID", { exact: true }).getAttribute("readonly"), "");
    await page.getByLabel("Private phone").fill("+0000000141");
    await page.getByRole("button", { name: "Save student" }).click();
    await page.getByRole("status").filter({ hasText: "Student saved." }).waitFor();
    await page.reload();
    assert.equal(await page.getByLabel("Private phone").inputValue(), "+0000000141");
    await checkResponsive("detail");
    await page.goto(attendanceUrl);
    const marks = page.getByRole("region", { name: "Attendance marks for this session" });
    const firstMark = marks.getByRole("combobox").first();
    const nextStatus = await firstMark.inputValue() === "late" ? "present" : "late";
    await firstMark.selectOption(nextStatus);
    const save = page.getByRole("button", { name: "Save", exact: true });
    const saveFeedback = page.locator('[data-feedback="marks"]');
    const attendanceRequest = (url: URL) => url.pathname === "/attendance";
    let release!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    await page.route(attendanceRequest, async route => {
      if (route.request().method() !== "POST") return route.fallback();
      await hold;
      await route.abort();
    });
    try {
      await save.click();
      await saveFeedback.getByText("Saving attendance…").waitFor();
      assert.equal(await save.isDisabled(), true);
    } finally { release(); }
    await saveFeedback.getByText(/result could not be confirmed/).waitFor();
    assert.equal(await firstMark.inputValue(), nextStatus, "Failed save preserves the draft");
    await page.unroute(attendanceRequest);
    await save.click();
    await saveFeedback.getByText(/Attendance saved/).waitFor();
    await page.waitForLoadState("networkidle");
    await page.reload();
    assert.equal(await firstMark.inputValue(), nextStatus);
    const date = page.getByLabel("Date", { exact: true });
    const start = page.getByLabel("Start (optional)");
    const end = page.getByLabel("End (optional)");
    const create = page.getByRole("button", { name: "Create session", exact: true });
    await date.fill("2026-06-01");
    await start.fill("09:00");
    await create.click();
    await page.locator('[data-feedback="create"]').getByText(/Enter both times/).waitFor();
    await page.waitForFunction(() => document.activeElement?.getAttribute("name") === "endTime");
    assert.equal(await start.inputValue(), "09:00");
    await end.fill("10:00");
    await create.click();
    await page.locator('[data-feedback="create"]').getByText(/Attendance session created/).waitFor();
    await page.getByRole("button", { name: /2026-06-01 · midterm/ }).click();
    await page.getByRole("button", { name: "Delete this attendance session" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete session" }).click();
    await page.locator('[data-feedback="delete"]').getByText("Attendance session removed.").waitFor();
    await page.goto(rosterUrl);
    const rosterName = "Synthetic Manual Student";
    await page.getByLabel("Student ID", { exact: true }).fill("STU-01A-MANUAL");
    await page.getByLabel("Student name", { exact: true }).fill(rosterName);
    await page.getByRole("button", { name: "Add to roster", exact: true }).click();
    await page.getByText("Student enrolled.", { exact: true }).waitFor();
    const member = page.getByRole("listitem").filter({ hasText: rosterName });
    await member.getByText("Remove from roster", { exact: true }).click();
    await member.getByRole("button", { name: "Confirm removal" }).click();
    await member.getByRole("button", { name: "Restore enrollment" }).waitFor();
    await member.getByRole("button", { name: "Restore enrollment" }).click();
    await member.getByText(/Active enrollment/).waitFor();

    const batchReview = page.locator("section").filter({ has: page.getByRole("heading", { name: "Enroll a batch", exact: true }) });
    const batchId = (await batchReview.getByLabel("Home batch").selectOption({ index: 1 }))[0];
    await page.goto(`${origin}/students/new`);
    await page.getByLabel("Student ID", { exact: true }).fill("000-BROWSER-BATCH");
    await page.getByLabel("Student name", { exact: true }).fill("Synthetic Batch Candidate");
    await page.locator("select[name=homeBatchId]").selectOption(batchId);
    await page.getByRole("button", { name: "Add student", exact: true }).click();
    await page.getByRole("heading", { name: "Synthetic Batch Candidate", exact: true }).waitFor();
    await page.goto(rosterUrl);
    await batchReview.getByLabel("Home batch").selectOption(batchId);
    await batchReview.getByLabel("Audience for new enrollments").selectOption("merged");
    await batchReview.getByRole("button", { name: "Preview enrollment", exact: true }).click();
    await batchReview.getByRole("list", { name: "Batch candidates" }).getByText(/Synthetic Batch Candidate/).waitFor();
    await batchReview.getByRole("button", { name: /^Enroll \d+ students?$/ }).click();
    await batchReview.getByRole("heading", { name: "Receipt" }).waitFor();

    const anonymous = await browser.newPage();
    await anonymous.goto(`${origin}/students`);
    await anonymous.waitForURL(url => url.pathname === "/login");
    assert.equal(await anonymous.getByText("Synthetic Batch Candidate").count(), 0);
    await anonymous.close();
    await page.waitForLoadState("networkidle");
    assert.deepEqual(errors, []);
    await addPrintRoster();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(new URL(printHref, origin).href);
    await page.getByRole("button", { name: "Print roll-call" }).waitFor();
    assert.equal(await page.getByText(/Long Synthetic Student Name/).count(), 57);
    await page.pdf({ path: `${captures}/roll-call-multi-a4.pdf`, preferCSSPageSize: true });
    console.log("Student roster browser: CSV and Excel preview and confirmation, both downloads, roster parity, denied download, A4 roll-call, directory and enrollment flows, captured marks, axe and three viewport checks passed.");
  } finally { await browser.close(); }
}

/** ATT-03A compiled review: teacher submit/reopen/resubmit, reviewer lock/void/restore/lock-all, history, keyboard, axe and three widths. */
const daysAfter = (iso: string, days: number) => { const [y, m, d] = iso.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10); };
let rutLabRoom = 0;
let vacancyTeacher = 0;
const leaveCookies: Record<string, string> = {};

/** TASK-01A: My day as a teacher, an approver, a coordinator, a viewer and an unlinked administrator; a missed roll-call started from it. */
async function checkMyDayReview() {
  const output = ".tmp/task-01a/browser";
  await mkdir(output, { recursive: true });
  const browser = await chromium.launch({ channel: "msedge" });
  type Page = import("playwright").Page;
  const axeAt = async (page: Page, label: string) => {
    await page.addScriptTag({ path: requireFromRepo.resolve("axe-core/axe.min.js") });
    const violations = await page.evaluate(async () => {
      const axe = (window as Window & { axe?: { run: (node: Document, options: unknown) => Promise<{ violations: Array<{ id: string; nodes: Array<{ target: unknown; failureSummary?: string }> }> }> } }).axe!;
      return (await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa"] })).violations
        .map(item => ({ id: item.id, nodes: item.nodes.map(node => `${JSON.stringify(node.target)} ${node.failureSummary ?? ""}`) }));
    });
    assert.deepEqual(violations, [], `${label} accessibility: ${JSON.stringify(violations)}`);
  };
  const widths = async (page: Page, name: string) => {
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(150);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth
        ? [...document.querySelectorAll("body *")].filter(e => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 6).map(e => `${e.tagName}.${String((e as HTMLElement).className).slice(0, 60)} ${Math.round(e.getBoundingClientRect().right)}`) : []);
      assert.deepEqual(wide, [], `${name} overflows at ${width}px`);
      await axeAt(page, `${name} ${width}px`);
      await page.screenshot({ path: `${output}/${name}-${width}.png`, fullPage: true });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  };
  const text = async (locator: import("playwright").Locator) => ((await locator.first().textContent()) ?? "").replace(/\s+/g, " ").trim().slice(0, 2000);
  const as = async (who: string, to: string) => { const page = await browser.newPage({ viewport: { width: 1440, height: 900 } }); await page.goto(`${controlOrigin}/as/${who}?to=${encodeURIComponent(to)}`); return page; };
  const today = dhakaToday(), lastWeek = daysAfter(today, -7);
  const recorded: Record<string, string> = {};
  try {
    // 1. Teacher SYA: My day is first in the menu; last week's classes are missed roll-calls; today is on the timeline; the leave lines show.
    const teacher = await as("teacher", "/my-day");
    await teacher.getByRole("heading", { name: "My day", level: 1 }).waitFor();
    recorded.menuFirst = await text(teacher.getByRole("navigation", { name: "Main" }).getByRole("link"));
    assert.match(recorded.menuFirst, /^My day$/, "My day is the first navigation item");
    const actions = teacher.locator("#actions");
    recorded.teacherActions = await text(actions);
    assert.match(recorded.teacherActions, /Roll-call not taken/, "last week's classes are listed");
    assert.match(recorded.teacherActions, /waiting for a decision/, "own pending application line");
    assert.match(recorded.teacherActions, /not arranged yet/, "own approved leave with unarranged classes");
    assert.doesNotMatch(recorded.teacherActions, /Synthetic private reason/, "no reason on My day");
    recorded.today = await text(teacher.locator("#today"));
    assert.match(recorded.today, /Start roll-call|Open roll-call/, "today's classes carry a roll-call button");
    recorded.next = await text(teacher.locator("#next"));
    assert.match(recorded.next, /Casual leave/, "own approved leave in the next 7 days");
    await widths(teacher, "teacher");

    // 2. Start a missed roll-call: Attendance opens filled in for last week's date; Create removes it from My day.
    const before = await actions.locator("section[aria-labelledby=g-missed] li").count();
    await actions.locator("section[aria-labelledby=g-missed] li").last().getByRole("link", { name: /^Start roll-call/ }).click();
    await teacher.waitForURL(/\/attendance\?/);
    const note = teacher.getByRole("status").filter({ hasText: /The form below is filled in/ });
    recorded.prefill = await text(note);
    assert.doesNotMatch(recorded.prefill, / today /, "a past class is not called today's");
    assert.equal(await teacher.locator("input[type=date]").first().inputValue(), lastWeek, "the form has last week's date");
    await widths(teacher, "past-slot");
    await teacher.getByRole("button", { name: "Create and open roll-call" }).click();
    await teacher.getByRole("status").filter({ hasText: /every student marked present/ }).first().waitFor();
    recorded.afterCreate = teacher.url();
    await teacher.goto(`${origin}/my-day`);
    recorded.afterActions = await text(teacher.locator("#actions"));
    const after = await teacher.locator("#actions section[aria-labelledby=g-missed] li").count();
    assert.equal(after, before - 1, "the started class leaves Roll-call not taken");
    recorded.drafts = await text(teacher.locator("#actions section[aria-labelledby=g-drafts]"));
    assert.match(recorded.drafts, /Draft/, "the new session waits to be submitted");

    // 3. A slot out of the window, or another teacher's, is refused with the existing message.
    const group = /group=(\d+)/.exec(await actions.locator("a[href*=slot]").first().getAttribute("href") ?? "")?.[1];
    if (group) {
      await teacher.goto(`${origin}/attendance?group=${group}&slot=${daysAfter(today, -21)}.r1.540.615`);
      recorded.refusedSlot = await text(teacher.getByRole("status").filter({ hasText: /unavailable/ }));
      assert.match(recorded.refusedSlot, /unavailable/, "out-of-window slot refused");
    }

    // 4. Approver: leave to decide, with type and dates but no reason.
    const approver = await as("approver", "/my-day");
    recorded.approver = await text(approver.locator("#actions"));
    assert.match(recorded.approver, /Leave to decide/);
    assert.match(recorded.approver, /SYA · Casual leave/);
    assert.doesNotMatch(recorded.approver, /Synthetic private reason/);
    recorded.approverUnlinked = await text(approver.getByRole("note").last());
    await widths(approver, "approver");

    // 5. Coordinator: leave classes to arrange, without the type.
    const coordinator = await as("coordinator", "/my-day");
    recorded.coordinator = await text(coordinator.locator("#actions"));
    assert.match(recorded.coordinator, /Leave classes to arrange/);
    assert.match(recorded.coordinator, /0 of \d+ classes arranged/);
    assert.doesNotMatch(recorded.coordinator, /Casual leave|Synthetic private reason/);
    await widths(coordinator, "coordinator");

    // 6. Viewer: nothing to do, not linked.
    const viewer = await as("viewer", "/my-day");
    recorded.viewer = await text(viewer.locator("main"));
    assert.match(recorded.viewer, /Nothing needs your action/);
    assert.match(recorded.viewer, /not linked to a teacher record/);
    await widths(viewer, "viewer");

    // 7. Administrator: the Dashboard is unchanged and still the sign-in page.
    const admin = await as("admin", "/my-day");
    recorded.admin = await text(admin.locator("#actions"));
    await widths(admin, "admin");
    console.log(JSON.stringify({ task01a: "passed", today, recorded }, null, 2));
  } catch (error) {
    console.log(JSON.stringify({ task01a: "failed", recorded }, null, 2));
    throw error;
  } finally {
    await browser.close();
  }
}

/** TASK-01B: personal tasks, a class-linked and a repeating task, a duty from assignment to closing, and privacy, for each role. */
async function checkTasksReview() {
  const output = ".tmp/task-01b/browser";
  await mkdir(output, { recursive: true });
  const browser = await chromium.launch({ channel: "msedge" });
  type Page = import("playwright").Page;
  const axeAt = async (page: Page, label: string) => {
    await page.addScriptTag({ path: requireFromRepo.resolve("axe-core/axe.min.js") });
    const violations = await page.evaluate(async () => {
      const axe = (window as Window & { axe?: { run: (node: Document, options: unknown) => Promise<{ violations: Array<{ id: string; nodes: Array<{ target: unknown; failureSummary?: string }> }> }> } }).axe!;
      return (await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa"] })).violations
        .map(item => ({ id: item.id, nodes: item.nodes.map(node => `${JSON.stringify(node.target)} ${node.failureSummary ?? ""}`) }));
    });
    assert.deepEqual(violations, [], `${label} accessibility: ${JSON.stringify(violations)}`);
  };
  const widths = async (page: Page, name: string) => {
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(150);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth
        ? [...document.querySelectorAll("body *")].filter(e => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest(".table-region")).slice(0, 6).map(e => `${e.tagName}.${String((e as HTMLElement).className).slice(0, 60)} ${Math.round(e.getBoundingClientRect().right)}`) : []);
      assert.deepEqual(wide, [], `${name} overflows at ${width}px`);
      await axeAt(page, `${name} ${width}px`);
      await page.screenshot({ path: `${output}/${name}-${width}.png`, fullPage: true });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  };
  const text = async (locator: import("playwright").Locator) => ((await locator.first().textContent()) ?? "").replace(/\s+/g, " ").trim().slice(0, 2500);
  const as = async (who: string, to: string) => { const page = await browser.newPage({ viewport: { width: 1440, height: 900 } }); await page.goto(`${controlOrigin}/as/${who}?to=${encodeURIComponent(to)}`); await page.locator("main h1").first().waitFor(); return page; };
  const today = dhakaToday(), yesterday = daysAfter(today, -1);
  const recorded: Record<string, string> = {};
  const saveTask = async (page: Page, fill: () => Promise<void>) => {
    await page.goto(`${origin}/tasks/new`);
    await page.locator("main h1").first().waitFor();
    await fill();
    await page.getByRole("button", { name: "Add task" }).click();
    await page.waitForURL(/\/tasks\/\d+\?saved=1/);
    return Number(/\/tasks\/(\d+)/.exec(page.url())![1]);
  };
  try {
    // 1. Teacher SYA: Tasks is second in the menu and starts empty; add an overdue High task with a checklist.
    const teacher = await as("teacher", "/tasks");
    const menu = await teacher.getByRole("navigation", { name: "Main" }).getByRole("link").allTextContents();
    recorded.menu = menu.slice(0, 3).join(" | ");
    assert.deepEqual(menu.slice(0, 2).map(t => t.trim()), ["My day", "Tasks"], "Tasks follows My day");
    assert.ok(!menu.some(t => t.trim() === "Duties"), "a teacher does not assign duties");
    recorded.empty = await text(teacher.locator("main"));
    assert.match(recorded.empty, /Nothing to do/);
    await widths(teacher, "tasks-empty");
    const overdueId = await saveTask(teacher, async () => {
      await teacher.getByLabel("Title").fill("Return lab reports, set 3");
      await teacher.getByLabel(/^Due date/).fill(today);
      await teacher.getByLabel(/^Time/).fill("00:01");
      await teacher.getByLabel("High", { exact: true }).check();
      await teacher.getByText("More: repeat, checklist and notes").click();
      await teacher.getByRole("button", { name: "Add item" }).click();
      await teacher.getByLabel("Item 1", { exact: true }).fill("Mark scripts");
      await teacher.getByRole("button", { name: "Add item" }).click();
      await teacher.getByLabel("Item 2", { exact: true }).fill("Enter totals");
    });
    recorded.detail = await text(teacher.locator("main"));
    assert.match(recorded.detail, /Overdue/);
    assert.match(recorded.detail, /Checklist · 0 of 2/);
    await teacher.getByLabel("Mark scripts").check();
    await teacher.getByRole("status").filter({ hasText: "1 of 2 checklist items done" }).waitFor();
    await widths(teacher, "task-detail");

    // 2. A task on one of today's classes shows under that class on My day.
    await saveTask(teacher, async () => {
      await teacher.getByLabel("Title").fill("Bring lab kits");
      await teacher.getByLabel("A class").check();
      const classes = teacher.getByRole("combobox", { name: /^Class/ });
      const option = await classes.locator("option").nth(1).getAttribute("value");
      await classes.selectOption(option!);
    });
    recorded.classTask = await text(teacher.locator("main dl"));
    assert.match(recorded.classTask, /Today|Tomorrow|\d{2}:\d{2}/, "the class start became the due");

    // 3. A task repeating before each class of a course; done creates the next one; Undo removes it again.
    await teacher.goto(`${origin}/tasks/new`);
    await teacher.locator("main h1").first().waitFor();
    await widths(teacher, "task-form");
    await saveTask(teacher, async () => {
      await teacher.getByLabel("Title").fill("Weekly lab preparation");
      await teacher.getByLabel("Course", { exact: true }).check();
      const course = await teacher.getByRole("combobox", { name: "Course" }).locator("option").nth(1).getAttribute("value");
      await teacher.getByRole("combobox", { name: "Course" }).selectOption(course!);
      await teacher.getByText("More: repeat, checklist and notes").click();
      await teacher.getByLabel("Repeats").selectOption("before_class");
    });
    recorded.repeat = await text(teacher.locator("main dl"));
    assert.match(recorded.repeat, /Before each class/);
    await teacher.goto(`${origin}/tasks`);
    await teacher.locator("main h1").first().waitFor();
    await teacher.getByRole("button", { name: "Mark done: Weekly lab preparation" }).first().click();
    recorded.repeatDone = await text(teacher.getByRole("status").filter({ hasText: /Marked done: Weekly lab preparation/ }));
    assert.match(recorded.repeatDone, /next one is due|last in this series/);
    await teacher.getByRole("button", { name: "Undo" }).click();
    await teacher.getByRole("status").filter({ hasText: /Reopened: Weekly lab preparation/ }).waitFor();
    await teacher.reload();
    await teacher.locator("main h1").first().waitFor();
    assert.equal(await teacher.getByRole("button", { name: "Mark done: Weekly lab preparation" }).count(), 1, "undo leaves one open occurrence");
    recorded.upcoming = await text(teacher.locator("main"));
    assert.match(recorded.upcoming, /Overdue/);
    await widths(teacher, "tasks-upcoming");
    await teacher.goto(`${origin}/tasks?view=course`);
    await teacher.locator("main h1").first().waitFor();
    recorded.byCourse = await text(teacher.locator("main"));
    assert.match(recorded.byCourse, /next class/);
    await widths(teacher, "tasks-by-course");

    // 4. Coordinator: assign a duty due yesterday to the whole department; record it for SYB with a note.
    const coordinator = await as("coordinator", "/duties");
    recorded.coordinatorMenu = (await coordinator.getByRole("navigation", { name: "Main" }).getByRole("link").allTextContents()).join(" | ");
    assert.match(recorded.coordinatorMenu, /Duties/);
    await widths(coordinator, "duties-empty");
    await coordinator.goto(`${origin}/duties/new`);
    await coordinator.locator("main h1").first().waitFor();
    await coordinator.getByLabel("Title").fill("Submit class-test marks");
    await coordinator.getByLabel(/^Due date/).fill(yesterday);
    await coordinator.getByLabel("Description (optional)").fill("Enter the totals in the shared sheet.");
    await coordinator.getByRole("button", { name: "All teachers of the department" }).click();
    await widths(coordinator, "duty-new");
    await coordinator.getByRole("button", { name: /^Assign duty to \d+ teachers?$/ }).click();
    await coordinator.waitForURL(/\/duties\/\d+\?saved=1/);
    const dutyId = Number(/\/duties\/(\d+)/.exec(coordinator.url())![1]);
    recorded.dutyNew = await text(coordinator.locator("main"));
    assert.match(recorded.dutyNew, /0 of \d+ done/);
    assert.match(recorded.dutyNew, /Past due/);
    await coordinator.getByRole("button", { name: /^Record as done for .*Teacher B/ }).click();
    await coordinator.getByLabel("Note (optional)").fill("Sent on paper");
    await coordinator.getByRole("button", { name: /^Record for/ }).click();
    await coordinator.getByRole("status").filter({ hasText: /Recorded as done for/ }).waitFor();

    // 5. Teacher: the duty is due on My day; mark it done with a note; SYB's note stays hidden.
    await teacher.goto(`${origin}/my-day`);
    await teacher.locator("main h1").first().waitFor();
    recorded.myDayActions = await text(teacher.locator("#actions"));
    assert.match(recorded.myDayActions, /Duties due/);
    assert.match(recorded.myDayActions, /Submit class-test marks/);
    recorded.myDayTasks = await text(teacher.locator("#tasks"));
    assert.match(recorded.myDayTasks, /Return lab reports, set 3/);
    recorded.myDayToday = await text(teacher.locator("#today"));
    assert.match(recorded.myDayToday, /Task: Bring lab kits/);
    await widths(teacher, "my-day");
    await teacher.goto(`${origin}/tasks/duties/${dutyId}`);
    await teacher.locator("main h1").first().waitFor();
    recorded.assigneeDuty = await text(teacher.locator("main"));
    assert.doesNotMatch(recorded.assigneeDuty, /Sent on paper/, "fellow assignees' notes are hidden");
    assert.match(recorded.assigneeDuty, /Also assigned/);
    await teacher.getByLabel(/^Note/).fill("Uploaded to the shared sheet");
    await teacher.getByRole("button", { name: "Mark done" }).click();
    await teacher.getByRole("status").filter({ hasText: /Marked done: Submit class-test marks/ }).waitFor();
    await widths(teacher, "duty-assignee");
    await teacher.goto(`${origin}/tasks?view=done`);
    await teacher.locator("main h1").first().waitFor();
    recorded.done = await text(teacher.locator("main"));
    assert.match(recorded.done, /Submit class-test marks/);
    await widths(teacher, "tasks-done");

    // 6. Coordinator sees both completions, notes and the history; the approver (also an assigner) closes it.
    await coordinator.goto(`${origin}/duties/${dutyId}`);
    await coordinator.locator("main h1").first().waitFor();
    recorded.dutyProgress = await text(coordinator.locator("main"));
    assert.match(recorded.dutyProgress, /2 of \d+ done/);
    assert.match(recorded.dutyProgress, /Uploaded to the shared sheet/);
    assert.match(recorded.dutyProgress, /recorded by/);
    assert.match(recorded.dutyProgress, /recorded it as done for/);
    await widths(coordinator, "duty-progress");
    const approver = await as("approver", `/duties/${dutyId}`);
    await approver.getByRole("button", { name: "Close", exact: true }).click();
    await approver.getByRole("dialog").getByRole("button", { name: "Close duty" }).click();
    await approver.getByRole("status").filter({ hasText: /Closed "Submit class-test marks"/ }).waitFor();
    await approver.goto(`${origin}/duties`);
    await approver.locator("main h1").first().waitFor();
    recorded.duties = await text(approver.locator("main"));
    assert.match(recorded.duties, /Closed · 1/);
    await widths(approver, "duties-list");

    // 7. Privacy: the viewer has no Duties, cannot open the teacher's task, and the duty page is not theirs.
    const viewer = await as("viewer", "/tasks");
    recorded.viewerMenu = (await viewer.getByRole("navigation", { name: "Main" }).getByRole("link").allTextContents()).join(" | ");
    assert.doesNotMatch(recorded.viewerMenu, /Duties/);
    await widths(viewer, "viewer-tasks");
    // A record that is not theirs renders the portal's not-found page (streamed, as every record page) with none of its content.
    const notTheirs = async (page: Page, path: string) => {
      await page.goto(`${origin}${path}`);
      await page.locator("main h1").first().waitFor();
      const body = await text(page.locator("main"));
      assert.match(body, /That record could not be found/, `${path} is refused`);
      assert.doesNotMatch(body, /Return lab reports|Submit class-test marks|Uploaded to the shared sheet|Sent on paper/, `${path} shows nothing of the record`);
      return body;
    };
    for (const path of [`/tasks/${overdueId}`, `/tasks/${overdueId}/edit`, `/duties/${dutyId}`, `/tasks/duties/${dutyId}`]) recorded[`viewer ${path}`] = await notTheirs(viewer, path);
    recorded.coordinatorTask = await notTheirs(coordinator, `/tasks/${overdueId}`);

    // 8. Unlinked administrator: no class links; My day has the Tasks card.
    const admin = await as("admin", "/tasks/new");
    recorded.adminForm = await text(admin.locator("main form"));
    assert.doesNotMatch(recorded.adminForm, /A class/);
    assert.match(recorded.adminForm, /need an account linked to a teacher record/);
    await admin.goto(`${origin}/my-day`);
    await admin.locator("main h1").first().waitFor();
    recorded.adminMyDay = await text(admin.locator("main"));
    assert.match(recorded.adminMyDay, /Nothing due today/);
    await widths(admin, "admin-my-day");
    console.log(JSON.stringify({ task01b: "passed", today, recorded }, null, 2));
  } catch (error) {
    console.log(JSON.stringify({ task01b: "failed", recorded }, null, 2));
    throw error;
  } finally {
    await browser.close();
  }
}

/** LEAVE-01B: files on apply and later, private downloads, the printed application, the month calendar and its print, and the teacher week. */
async function checkLeaveFilesReview() {
  const output = ".tmp/leave-01b/browser";
  await mkdir(output, { recursive: true });
  const browser = await chromium.launch({ channel: "msedge" });
  type Page = import("playwright").Page;
  const axeAt = async (page: Page, label: string) => {
    await page.addScriptTag({ path: requireFromRepo.resolve("axe-core/axe.min.js") });
    const violations = await page.evaluate(async () => {
      const axe = (window as Window & { axe?: { run: (node: Document, options: unknown) => Promise<{ violations: Array<{ id: string; nodes: Array<{ target: unknown; failureSummary?: string }> }> }> } }).axe!;
      return (await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa"] })).violations
        .map(item => ({ id: item.id, nodes: item.nodes.map(node => `${JSON.stringify(node.target)} ${node.failureSummary ?? ""}`) }));
    });
    assert.deepEqual(violations, [], `${label} accessibility: ${JSON.stringify(violations)}`);
  };
  const widths = async (page: Page, name: string) => {
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(150);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth
        ? [...document.querySelectorAll("body *")].filter(e => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 6).map(e => `${e.tagName}.${String((e as HTMLElement).className).slice(0, 60)} ${Math.round(e.getBoundingClientRect().right)}`) : []);
      assert.deepEqual(wide, [], `${name} overflows at ${width}px`);
      await axeAt(page, `${name} ${width}px`);
      await page.screenshot({ path: `${output}/${name}-${width}.png`, fullPage: true });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  };
  const printed = async (page: Page, name: string, landscape: boolean) => {
    await page.emulateMedia({ media: "print" });
    await page.screenshot({ path: `${output}/${name}-print.png`, fullPage: true });
    const pdf = await page.pdf({ path: `${output}/${name}.pdf`, preferCSSPageSize: true, printBackground: true });
    // The PDF Edge produced: every page A4 (595 × 842 pt), in the expected orientation.
    const boxes = [...pdf.toString("latin1").matchAll(/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)\s*\]/g)].map(m => [Math.round(Number(m[1])), Math.round(Number(m[2]))]);
    const a4 = landscape ? [842, 595] : [595, 842];
    assert.ok(boxes.length > 0 && boxes.every(([w, h]) => Math.abs(w - a4[0]) <= 2 && Math.abs(h - a4[1]) <= 2), `${name} page size: ${JSON.stringify(boxes)}`);
    recorded[`${name}Pages`] = `${boxes.length} × A4 ${landscape ? "landscape" : "portrait"}`;
    await page.emulateMedia({ media: "screen" });
  };
  const text = async (locator: import("playwright").Locator) => ((await locator.first().textContent()) ?? "").replace(/\s+/g, " ").trim().slice(0, 500);
  const as = async (who: string, to: string) => { const page = await browser.newPage({ viewport: { width: 1440, height: 900 } }); await page.goto(`${controlOrigin}/as/${who}?to=${encodeURIComponent(to)}`); return page; };
  const PDF = Buffer.from("%PDF-1.4\n% synthetic leave letter\n%%EOF\n");
  const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
  const today = dhakaToday(), tomorrow = daysAfter(today, 1), month = today.slice(0, 7);
  const recorded: Record<string, string> = {};
  const REASON = "Synthetic private family matter";
  try {
    // 1. Teacher SYA applies with one PDF; the application and its file are saved together.
    const teacher = await as("teacher", "/leave/apply");
    await teacher.getByRole("heading", { name: "Apply for leave" }).waitFor();
    const typeSelect = teacher.getByLabel("Leave type");
    await typeSelect.selectOption((await typeSelect.locator("option", { hasText: "Casual leave" }).getAttribute("value"))!);
    await teacher.getByLabel("First date").fill(today);
    await teacher.getByLabel("Last date").fill(tomorrow);
    await teacher.getByLabel(/^Reason/).fill(REASON);
    await teacher.getByLabel(/^Attachments/).setInputFiles({ name: "Medical letter.pdf", mimeType: "application/pdf", buffer: PDF });
    await widths(teacher, "apply-files");
    await teacher.getByRole("button", { name: "Send application" }).click();
    await teacher.waitForURL(/\/leave\/\d+\?sent=1/);
    const leaveId = Number(/\/leave\/(\d+)/.exec(teacher.url())![1]);
    const files = teacher.locator("section[aria-labelledby=files-h]");
    await files.getByText("Medical letter.pdf").waitFor();
    recorded.filesAfterApply = await text(files);
    assert.match(recorded.filesAfterApply, /1 of 3/, "one file saved with the application");

    // 2. A disguised file is refused by its content; a PNG is added; then the PNG is removed after a confirmation.
    await files.getByLabel(/^Add /).setInputFiles({ name: "notes.pdf", mimeType: "application/pdf", buffer: Buffer.from("plain text, not a PDF") });
    await files.getByRole("button", { name: "Add", exact: true }).click();
    await files.getByRole("alert").filter({ hasText: /\S/ }).waitFor();
    recorded.refused = await text(files.getByRole("alert"));
    await files.getByLabel(/^Add /).setInputFiles({ name: "scan.png", mimeType: "image/png", buffer: PNG });
    await files.getByRole("button", { name: "Add", exact: true }).click();
    await files.getByText("scan.png").waitFor();
    await files.getByText("2 of 3").waitFor();
    await widths(teacher, "attachments");
    await files.getByRole("button", { name: "Remove scan.png" }).click();
    const confirm = teacher.getByRole("dialog");
    recorded.removeConfirm = await text(confirm);
    await confirm.getByRole("button", { name: "Remove file" }).click();
    await files.getByText("1 of 3").waitFor();
    await teacher.reload();
    recorded.history = await text(teacher.locator("main").getByText(/File removed/));

    // 3. Downloads: the teacher gets the bytes with safe headers; the coordinator and viewer get 404 and no section.
    const fileHref = (await files.getByRole("link", { name: "Download Medical letter.pdf" }).getAttribute("href"))!;
    const own = await teacher.request.get(`${origin}${fileHref}`);
    assert.equal(own.status(), 200); assert.deepEqual(Buffer.from(await own.body()), PDF, "the stored bytes");
    const headers = own.headers();
    assert.equal(headers["content-type"], "application/pdf"); assert.equal(headers["x-content-type-options"], "nosniff");
    assert.match(headers["content-disposition"], /^attachment;/); assert.match(headers["cache-control"], /no-store/);
    recorded.downloadHeaders = JSON.stringify({ type: headers["content-type"], disposition: headers["content-disposition"], csp: headers["content-security-policy"] });
    const coordinator = await as("coordinator", `/leave/${leaveId}`);
    await coordinator.getByRole("heading", { name: "Affected classes" }).waitFor();
    assert.equal(await coordinator.locator("section[aria-labelledby=files-h]").count(), 0, "no files section for the coordinator");
    assert.equal((await coordinator.request.get(`${origin}${fileHref}`)).status(), 404, "coordinator download refused");
    // The portal streams (loading.tsx), so notFound() arrives after a 200 status: check the refusal and that nothing private is in the response.
    const refusedPrint = await coordinator.request.get(`${origin}/leave/${leaveId}/print`);
    const refusedBody = await refusedPrint.text();
    assert.match(refusedBody, /That record could not be found/, "coordinator print refused");
    assert.doesNotMatch(refusedBody, new RegExp(`${REASON}|Medical letter|Casual leave|Head of Department`), "nothing private in the refused print");
    recorded.coordinatorPrint = `HTTP ${refusedPrint.status()}, not-found page, no reason, type or file names`;
    const viewer = await as("viewer", `/leave/calendar?month=${month}`);
    assert.equal((await viewer.request.get(`${origin}${fileHref}`)).status(), 404, "viewer download refused");

    // 4. The printed application while pending.
    await teacher.goto(`${origin}/leave/${leaveId}/print`);
    await teacher.getByText(/Pending — not decided/).first().waitFor();
    recorded.printPending = await text(teacher.locator("main"));
    await widths(teacher, "print-pending");
    await printed(teacher, "application-pending", false);

    // 5. Calendar before approval: the viewer sees nothing; the coordinator sees SYA marked pending.
    await viewer.getByRole("heading", { name: "Leave calendar" }).waitFor();
    assert.equal(await viewer.locator("table").getByText("SYA").count(), 0, "pending leave is not on the viewer's calendar");
    await coordinator.goto(`${origin}/leave/calendar?month=${month}`);
    await coordinator.locator("table li[title*='(pending)']").first().waitFor();
    recorded.calendarPending = await text(coordinator.locator("table li[title*='(pending)']"));
    await widths(coordinator, "calendar-pending");

    // 6. The approver approves; the print shows the decision; the viewer's calendar and print show SYA.
    const approver = await as("approver", `/leave/${leaveId}`);
    await approver.getByRole("button", { name: "Approve", exact: true }).click();
    await approver.getByRole("dialog").getByRole("button", { name: "Approve", exact: true }).click();
    await approver.getByRole("status").filter({ hasText: "Leave approved" }).waitFor();
    await approver.goto(`${origin}/leave/${leaveId}/print`);
    recorded.printApproved = await text(approver.locator("main"));
    assert.doesNotMatch(recorded.printApproved, /Pending — not decided/);
    await printed(approver, "application-approved", false);
    await viewer.reload();
    await viewer.locator("table").getByText("SYA").first().waitFor();
    assert.doesNotMatch(await viewer.locator("main").textContent() ?? "", /Casual leave|Synthetic private/, "no type or reason on the calendar");
    await widths(viewer, "calendar");
    await viewer.setViewportSize({ width: 390, height: 900 });
    recorded.agenda = await text(viewer.locator("div.sm\\:hidden"));
    await viewer.setViewportSize({ width: 1440, height: 900 });
    assert.match(recorded.agenda, /SYA/, "the phone agenda lists SYA");
    await printed(viewer, "calendar", true);

    // 7. The teacher week: SYA's own page shows the leave; the coordinator sees it without the type; a vacancy has no week panel.
    await teacher.goto(`${origin}/leave`);
    await teacher.getByRole("link", { name: "My week" }).click();
    await teacher.locator("#week").waitFor();
    recorded.week = await text(teacher.locator("#week"));
    assert.match(recorded.week, /Casual leave/, "the teacher sees their own leave type");
    await widths(teacher, "teacher-week");
    await coordinator.goto(teacher.url());
    await coordinator.locator("#week").waitFor();
    recorded.weekCoordinator = await text(coordinator.locator("#week"));
    assert.doesNotMatch(recorded.weekCoordinator, /Casual leave/, "no type for the coordinator");
    await widths(coordinator, "teacher-week-coordinator");
    const vacancyHref = `/teachers/${vacancyTeacher}`;
    const admin = await as("admin", vacancyHref);
    await admin.getByText("VAC-01B").first().waitFor();
    assert.equal(await admin.locator("#week").count(), 0, "no week panel for a vacancy");
    recorded.vacancy = `${vacancyHref}: no week panel`;
    console.log(JSON.stringify({ leave01b: "passed", today, leaveId, recorded }, null, 2));
  } catch (error) {
    console.log(JSON.stringify({ leave01b: "failed", recorded }, null, 2));
    throw error;
  } finally { await browser.close(); }
}

/** LEAVE-01A: a teacher applies, an approver decides, a coordinator arranges a class from the leave, and everyone sees Who is away without the type or reason. */
async function checkLeaveReview() {
  const output = ".tmp/leave-01a/browser";
  await mkdir(output, { recursive: true });
  const browser = await chromium.launch({ channel: "msedge" });
  type Page = import("playwright").Page;
  const axeAt = async (page: Page, label: string) => {
    await page.addScriptTag({ path: requireFromRepo.resolve("axe-core/axe.min.js") });
    const violations = await page.evaluate(async () => {
      const axe = (window as Window & { axe?: { run: (node: Document, options: unknown) => Promise<{ violations: Array<{ id: string; nodes: Array<{ target: unknown; failureSummary?: string }> }> }> } }).axe!;
      return (await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa"] })).violations
        .map(item => ({ id: item.id, nodes: item.nodes.map(node => `${JSON.stringify(node.target)} ${node.failureSummary ?? ""}`) }));
    });
    assert.deepEqual(violations, [], `${label} accessibility: ${JSON.stringify(violations)}`);
  };
  const widths = async (page: Page, name: string) => {
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(150);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth
        ? [...document.querySelectorAll("body *")].filter(e => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 6).map(e => `${e.tagName}.${String((e as HTMLElement).className).slice(0, 60)} ${Math.round(e.getBoundingClientRect().right)}`) : []);
      assert.deepEqual(wide, [], `${name} overflows at ${width}px`);
      await axeAt(page, `${name} ${width}px`);
      await page.screenshot({ path: `${output}/${name}-${width}.png`, fullPage: true });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  };
  const text = async (locator: import("playwright").Locator) => ((await locator.first().textContent()) ?? "").replace(/\s+/g, " ").trim().slice(0, 400);
  const as = async (who: string, to: string) => { const page = await browser.newPage({ viewport: { width: 1440, height: 900 } }); await page.goto(`${controlOrigin}/as/${who}?to=${encodeURIComponent(to)}`); return page; };
  const today = dhakaToday(), tomorrow = daysAfter(today, 1);
  const recorded: Record<string, string> = {};
  const REASON = "Synthetic private family matter";
  try {
    // 1. Teacher SYA applies for today and tomorrow; the preview counts days, shows the balance and today's classes.
    const teacher = await as("teacher", "/leave/apply");
    await teacher.getByRole("heading", { name: "Apply for leave" }).waitFor();
    const typeSelect = teacher.getByLabel("Leave type");
    await typeSelect.selectOption((await typeSelect.locator("option", { hasText: "Casual leave" }).getAttribute("value"))!);
    recorded.typeOption = await text(typeSelect.locator("option", { hasText: "Casual leave" }));
    await teacher.getByLabel("First date").fill(today);
    await teacher.getByLabel("Last date").fill(tomorrow);
    await teacher.getByLabel(/^Reason/).fill(REASON);
    await teacher.getByLabel(/^Note on arrangements/).fill("SYB can take the lab");
    await teacher.getByRole("complementary", { name: "Preview" }).getByText(/SYN-41/).first().waitFor({ timeout: 15000 });
    recorded.preview = await text(teacher.getByRole("complementary", { name: "Preview" }));
    await widths(teacher, "apply");
    await teacher.getByRole("button", { name: "Send application" }).click();
    await teacher.waitForURL(/\/leave\/\d+\?sent=1/);
    const leaveId = Number(/\/leave\/(\d+)/.exec(teacher.url())![1]);
    recorded.sent = await text(teacher.getByRole("status"));
    await widths(teacher, "sent");
    await teacher.goto(`${origin}/leave`);
    await teacher.getByRole("heading", { name: "My leave" }).waitFor();
    await widths(teacher, "my-leave");

    // 2. A viewer does not see pending leave; a coordinator sees it without the type or reason.
    const viewer = await as("viewer", "/leave/away");
    await viewer.getByRole("heading", { name: "Who is away" }).waitFor();
    recorded.awayPending = await text(viewer.locator("section").filter({ hasText: "On leave" }));
    assert.match(recorded.awayPending, /Nobody/, "pending leave is not shown to everyone");
    const coordinator = await as("coordinator", `/leave/${leaveId}`);
    await coordinator.getByRole("heading", { name: "Affected classes" }).waitFor();
    const coordinatorBody = await coordinator.locator("main").textContent() ?? "";
    assert.doesNotMatch(coordinatorBody, new RegExp(REASON), "no reason for the coordinator");
    assert.doesNotMatch(coordinatorBody, /Casual leave/, "no type for the coordinator");
    assert.match(coordinatorBody, /SYB can take the lab/, "the arrangements note");
    await widths(coordinator, "coordinator-pending");

    // 3. The approver decides from the Decide tab.
    const approver = await as("approver", "/leave/decide");
    await approver.getByRole("heading", { name: "Leave to decide" }).waitFor();
    await widths(approver, "decide");
    await approver.goto(`${origin}/leave/${leaveId}`);
    await approver.getByRole("heading", { name: "Affected classes" }).waitFor();
    assert.match(await approver.locator("main").textContent() ?? "", new RegExp(REASON), "the approver sees the reason");
    await approver.getByRole("button", { name: "Approve", exact: true }).click();
    const confirm = approver.getByRole("dialog");
    await confirm.getByRole("heading", { name: "Approve this leave?" }).waitFor();
    recorded.confirm = await text(confirm);
    await confirm.getByRole("button", { name: "Approve", exact: true }).click();
    await approver.getByRole("status").filter({ hasText: "Leave approved" }).waitFor();
    await widths(approver, "approved");

    // 4. Everyone sees SYA on leave today, without the type or reason; a two-week grid works at narrow widths.
    await viewer.reload();
    await viewer.locator("section").filter({ hasText: "On leave" }).getByText("SYA").first().waitFor();
    const awayBody = await viewer.locator("main").textContent() ?? "";
    assert.doesNotMatch(awayBody, /Casual leave|Synthetic private/, "no type or reason on Who is away");
    await widths(viewer, "away-day");
    await viewer.goto(`${origin}/leave/away?date=${today}&to=${daysAfter(today, 13)}`);
    await viewer.getByRole("region", { name: /^Who is away,/ }).waitFor();
    await widths(viewer, "away-range");

    // 5. The coordinator arranges a class from the leave: the cancel form opens filled in and linked.
    await coordinator.reload();
    recorded.affected = await text(coordinator.locator("section[aria-labelledby=classes-h]"));
    await coordinator.getByRole("link", { name: /^Cancel SYN-41\d\d on / }).first().click();
    const dialog = coordinator.getByRole("dialog");
    await dialog.getByText(/For SYA.s leave/).waitFor();
    recorded.prefill = await text(dialog.getByText(/For SYA.s leave/));
    recorded.dialog = await text(dialog);
    assert.equal(await dialog.getByLabel("Note").inputValue(), "On leave", "the note is filled in");
    await axeAt(coordinator, "prefilled cancel dialog");
    await dialog.getByRole("button", { name: "Cancel this class" }).click();
    await dialog.waitFor({ state: "hidden" });
    recorded.cancelled = await text(coordinator.locator('p[role="status"]').filter({ hasText: /\S/ }));
    await coordinator.goto(`${origin}/leave/${leaveId}`);
    recorded.arranged = await text(coordinator.locator("section[aria-labelledby=classes-h]"));
    assert.match(recorded.arranged, /1 of 2 arranged/, "one class arranged"); assert.match(recorded.arranged, /Cancelled.*· linked to this leave/, "the change is linked");
    await widths(coordinator, "coordinator-arranged");

    // 6. Managers: types, balances and all applications; the dashboard notice for the teacher.
    const admin = await as("admin", "/leave/types");
    await admin.getByRole("heading", { name: "Leave types" }).waitFor();
    await widths(admin, "types");
    await admin.goto(`${origin}/leave/balances`);
    await admin.getByRole("heading", { name: "Leave balances" }).waitFor();
    recorded.balances = await text(admin.getByRole("region", { name: /^Leave balances/ }));
    await widths(admin, "balances");
    await admin.goto(`${origin}/leave/all`);
    await widths(admin, "all");
    await teacher.goto(`${origin}/`);
    recorded.dashboard = await text(teacher.getByRole("status").filter({ hasText: /approved/i }));
    await widths(teacher, "dashboard");
    console.log(JSON.stringify({ leave01a: "passed", today, leaveId, recorded }, null, 2));
  } catch (error) {
    console.log(JSON.stringify({ leave01a: "failed", recorded }, null, 2));
    throw error;
  } finally { await browser.close(); }
}

/** RUT-05A: coordinator cancels, substitutes, adds and withdraws a make-up; the teacher and the substitute see the result. */
async function checkClassChangeReview() {
  const output = ".tmp/rut-05a/browser";
  await mkdir(output, { recursive: true });
  const browser = await chromium.launch({ channel: "msedge" });
  type Page = import("playwright").Page;
  const axeAt = async (page: Page, label: string) => {
    await page.addScriptTag({ path: requireFromRepo.resolve("axe-core/axe.min.js") });
    const violations = await page.evaluate(async () => {
      const axe = (window as Window & { axe?: { run: (node: Document, options: unknown) => Promise<{ violations: Array<{ id: string; nodes: Array<{ target: unknown; failureSummary?: string }> }> }> } }).axe!;
      return (await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa"] })).violations
        .map(item => ({ id: item.id, nodes: item.nodes.map(node => `${JSON.stringify(node.target)} ${node.failureSummary ?? ""}`) }));
    });
    assert.deepEqual(violations, [], `${label} accessibility: ${JSON.stringify(violations)}`);
  };
  const widths = async (page: Page, name: string, full = true) => {
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${name} overflows at ${width}px`);
      await axeAt(page, `${name} ${width}px`);
      await page.screenshot({ path: `${output}/${name}-${width}.png`, fullPage: full });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  };
  const notice = async (page: Page, text: RegExp) => {
    await page.locator('p[role="status"]').filter({ hasText: text }).first().waitFor();
    await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "status", undefined, { timeout: 5000 });
  };
  // Waits for the live check, ticks any confirmation it asks for, and returns the check text.
  const settleChecks = async (page: Page) => {
    const dialog = page.getByRole("dialog"), checks = dialog.locator('section[aria-live="polite"]');
    await page.waitForFunction(() => { const s = document.querySelector('dialog section[aria-live="polite"]'); return !!s && s.getAttribute("aria-busy") === "false" && !/Checking…|Complete the/.test(s.textContent ?? ""); });
    for (const box of await checks.getByRole("checkbox").all()) await box.check();
    await page.waitForFunction(() => !(document.querySelector('dialog button[type="submit"]') as HTMLButtonElement | null)?.disabled);
    return (await checks.textContent()) ?? "";
  };
  const today = dhakaToday(), nextWeek = daysAfter(today, 7);
  const recorded: Record<string, string> = {};
  try {
    // 1. Coordinator: the day's classes with filters, then a cancellation with validation.
    const admin = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await admin.goto(`${controlOrigin}/sign-in`);
    await admin.getByRole("heading", { name: "Class changes", exact: true }).waitFor();
    const classes = admin.getByRole("list", { name: /^Classes on / });
    await classes.getByText("SYN-4101", { exact: true }).waitFor();
    await classes.getByText("SYN-4102", { exact: true }).waitFor();
    await widths(admin, "day");
    await admin.getByRole("button", { name: /^Cancel SYN-4102 at / }).click();
    const dialog = admin.getByRole("dialog");
    await dialog.getByRole("heading", { name: /^Cancel SYN-4102 on / }).waitFor();
    await dialog.getByRole("button", { name: "Cancel this class" }).click();
    await dialog.getByRole("alert").waitFor();
    recorded.cancelError = (await dialog.getByRole("alert").textContent()) ?? "";
    await axeAt(admin, "cancel dialog with error");
    await dialog.screenshot({ path: `${output}/cancel-error.png` });
    await dialog.getByRole("radio", { name: "Teacher unavailable" }).check();
    await dialog.getByRole("textbox", { name: /^Note/ }).fill("Both lab teachers at a synthetic workshop");
    await dialog.getByRole("button", { name: "Cancel this class" }).click();
    await notice(admin, /./);
    recorded.cancelled = (await admin.locator('p[role="status"]').first().textContent()) ?? "";
    await classes.locator("li", { hasText: "SYN-4102" }).getByText("Cancelled", { exact: true }).waitFor();
    await admin.getByRole("button", { name: "Add make-up for SYN-4102" }).waitFor();

    // 2. Substitute SYB for SYA on the theory class, with the live check.
    await admin.getByRole("button", { name: /^Substitute for SYN-4101 at / }).click();
    await dialog.getByRole("heading", { name: /^Substitute for SYN-4101 on / }).waitFor();
    assert.equal(await dialog.getByRole("button", { name: "Save change" }).isDisabled(), true, "Save waits for a substitute");
    await dialog.getByRole("radio", { name: /SYB Synthetic Teacher B/ }).check();
    await dialog.getByRole("textbox", { name: /^Note/ }).fill("SYA at a synthetic exam board");
    recorded.substituteCheck = await settleChecks(admin);
    await axeAt(admin, "substitute dialog");
    await dialog.screenshot({ path: `${output}/substitute-dialog.png` });
    await dialog.getByRole("button", { name: "Save change" }).click();
    await notice(admin, /./);
    await classes.locator("li", { hasText: "SYN-4101" }).getByText("SYB for SYA", { exact: false }).waitFor();

    // 3. Make-up for the cancelled lab next week, prefilled from the cancellation; a later-hours slot asks to confirm.
    await admin.getByRole("button", { name: "Add make-up for SYN-4102" }).click();
    await dialog.getByRole("heading", { name: "Add a make-up class" }).waitFor();
    assert.match(await dialog.getByLabel("Replaces").locator("option:checked").textContent() ?? "", /cancelled/, "the cancellation is preselected");
    await dialog.getByLabel("Date").fill(nextWeek);
    await dialog.getByLabel("Start").fill("14:00");
    await dialog.getByLabel("End").fill("16:30");
    recorded.makeupCheck = await settleChecks(admin);
    for (const width of [390, 320]) {
      await admin.setViewportSize({ width, height: 900 });
      assert.equal(await admin.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `make-up dialog overflows at ${width}px`);
      await axeAt(admin, `make-up dialog ${width}px`);
      await dialog.screenshot({ path: `${output}/makeup-dialog-${width}.png` });
    }
    await admin.setViewportSize({ width: 1440, height: 900 });
    await dialog.getByRole("button", { name: "Save change" }).click();
    await notice(admin, /./);
    await classes.locator("li", { hasText: "SYN-4102" }).getByText(/make-up on /).waitFor();
    const aside = admin.getByRole("complementary", { name: "Upcoming changes and history" });
    for (const tag of ["Cancelled", "Substitute", "Make-up"]) await aside.getByText(tag, { exact: true }).first().waitFor();
    await widths(admin, "day-with-changes");

    // 4. The room date check: the make-up occupies SX-406 next week.
    await admin.goto(`${origin}/rooms/${rutLabRoom}/occupancy?basis=date&date=${nextWeek}`);
    await admin.getByText(/Make-up · class change #/).first().waitFor();
    await admin.goto(`${origin}/rooms/${rutLabRoom}/occupancy?basis=date&date=${today}`);
    await admin.getByText(/cancelled on this date by a class change/).first().waitFor();
    await widths(admin, "room-date");

    // 5. Assigned teacher: Today shows the class as covered and the lab as cancelled; My routine lists the changes.
    const teacher = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await teacher.goto(`${controlOrigin}/teacher`);
    await teacher.getByRole("heading", { name: "Today's classes" }).waitFor();
    await teacher.getByText(/Covered by SYB · no roll-call for you/).waitFor();
    await teacher.getByText(/^Cancelled · /).first().waitFor();
    assert.equal(await teacher.getByRole("link", { name: /^(Start|Open) roll-call for/ }).count(), 0, "no roll-call for covered or cancelled classes");
    await widths(teacher, "teacher-today");
    await teacher.goto(`${origin}/my-routine`);
    const mine = teacher.getByRole("region", { name: /Changes in the next 14 days/ });
    for (const text of ["SYN-4101", "SYN-4102"]) await mine.getByText(text, { exact: false }).first().waitFor();
    await widths(teacher, "teacher-my-routine");

    // 6. Substitute: Today offers the covered class; the roll-call opens in cover mode only.
    const substitute = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await substitute.goto(`${controlOrigin}/substitute`);
    await substitute.getByText(/Substitute · covering SYA/).waitFor();
    await widths(substitute, "substitute-today");
    await substitute.getByRole("link", { name: /^Start roll-call for .* at / }).click();
    await substitute.getByRole("button", { name: "Create and open roll-call" }).click();
    await substitute.getByRole("status").filter({ hasText: /every student marked present/ }).first().waitFor();
    await substitute.getByRole("status").filter({ hasText: /You are covering this group on a recorded class change/ }).first().waitFor();
    assert.equal(await substitute.locator('a[href*="/attendance/ledger"], a[href*="/attendance/marks"]').count(), 0, "no ledger or marks links in cover mode");
    assert.equal(await substitute.getByRole("button", { name: "Edit details" }).count(), 0, "a class-change session has no Edit details");
    await widths(substitute, "substitute-roll-call");

    // 7. Coordinator withdraws the make-up with a reason; it moves to history and the cancellation can be made up again.
    await admin.goto(`${origin}/routine/changes?date=${nextWeek}`);
    await admin.getByRole("button", { name: "Withdraw make-up for SYN-4102" }).click();
    await dialog.getByRole("heading", { name: "Withdraw this make-up?" }).waitFor();
    await dialog.getByRole("button", { name: "Withdraw change" }).click();
    await dialog.getByRole("alert").waitFor();
    await dialog.getByRole("textbox", { name: /^Reason for withdrawing/ }).fill("Lab teachers back early; synthetic");
    await axeAt(admin, "withdraw dialog");
    await dialog.screenshot({ path: `${output}/withdraw-dialog.png` });
    await dialog.getByRole("button", { name: "Withdraw change" }).click();
    await notice(admin, /./);
    await admin.getByText("History of withdrawn changes (1)").click();
    await admin.getByText(/Withdrawn by .*Lab teachers back early/).waitFor();
    await widths(admin, "withdrawn-history");
    await admin.goto(`${origin}/routine/changes?date=${today}`);
    await admin.getByRole("button", { name: "Add make-up for SYN-4102" }).waitFor();
    console.log(JSON.stringify({ rut05a: "passed", today, nextWeek, recorded }, null, 2));
  } finally {
    await browser.close();
  }
}

/** RUT-05B: Find free, the ranked substitute list, suggested make-up times, the change notice (screen, A4, CSV) and recording a covered class as extra load. */
async function checkFreeSearchReview() {
  const output = ".tmp/rut-05b/browser";
  await mkdir(output, { recursive: true });
  const browser = await chromium.launch({ channel: "msedge" });
  type Page = import("playwright").Page;
  const axeAt = async (page: Page, label: string) => {
    await page.addScriptTag({ path: requireFromRepo.resolve("axe-core/axe.min.js") });
    const violations = await page.evaluate(async () => {
      const axe = (window as Window & { axe?: { run: (node: Document, options: unknown) => Promise<{ violations: Array<{ id: string; nodes: Array<{ target: unknown; failureSummary?: string }> }> }> } }).axe!;
      return (await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa"] })).violations
        .map(item => ({ id: item.id, nodes: item.nodes.map(node => `${JSON.stringify(node.target)} ${node.failureSummary ?? ""}`) }));
    });
    assert.deepEqual(violations, [], `${label} accessibility: ${JSON.stringify(violations)}`);
  };
  const fits = async (page: Page, name: string, shot: () => Promise<unknown>, list = [390, 320]) => {
    for (const width of list) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${name} overflows at ${width}px`);
      await axeAt(page, `${name} ${width}px`);
      await shot();
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  };
  const widths = async (page: Page, name: string) => {
    for (const width of [1440, 390, 320]) await fits(page, name, () => page.screenshot({ path: `${output}/${name}-${width}.png`, fullPage: true }), [width]);
  };
  const notice = async (page: Page) => {
    await page.locator('p[role="status"]').first().waitFor();
    await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "status", undefined, { timeout: 5000 });
  };
  const settleChecks = async (page: Page) => {
    const checks = page.getByRole("dialog").locator('section[aria-live="polite"]');
    await page.waitForFunction(() => { const s = document.querySelector('dialog section[aria-live="polite"]'); return !!s && s.getAttribute("aria-busy") === "false" && !/Checking…|Complete the/.test(s.textContent ?? ""); });
    for (const box of await checks.getByRole("checkbox").all()) await box.check();
    await page.waitForFunction(() => !(document.querySelector('dialog button[type="submit"]') as HTMLButtonElement | null)?.disabled);
    return ((await checks.textContent()) ?? "").replace(/\s+/g, " ").slice(0, 300);
  };
  const text = async (locator: import("playwright").Locator) => ((await locator.textContent()) ?? "").replace(/\s+/g, " ").trim().slice(0, 400);
  const today = dhakaToday(), nextWeek = daysAfter(today, 7);
  // A day this week with HSC class hours (fixture windows: Saturday and Sunday) and no routine classes (they all meet today).
  const appDay = (iso: string) => (new Date(`${iso}T00:00:00Z`).getUTCDay() + 1) % 7;
  const openDay = [1, 2, 3, 4, 5, 6].map(n => daysAfter(today, n)).find(d => [0, 1].includes(appDay(d)) && appDay(d) !== appDay(today))!;
  const recorded: Record<string, string> = {};
  try {
    // 1. Find free from Class changes: teachers and rooms at the theory class time, with reasons; a bad time shows an alert.
    const admin = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await admin.goto(`${controlOrigin}/sign-in`);
    await admin.getByRole("heading", { name: "Class changes", exact: true }).waitFor();
    await admin.getByRole("link", { name: "Find free", exact: true }).click();
    await admin.getByRole("heading", { name: "Find free", exact: true }).waitFor();
    await admin.getByLabel("End").fill("08:00");
    await admin.getByLabel("Start").fill("09:00");
    await admin.getByRole("button", { name: "Search", exact: true }).click();
    await admin.locator("#free-end-error").waitFor();
    recorded.findFreeError = await text(admin.locator("#free-end-error"));
    await axeAt(admin, "find free with error");
    await admin.getByLabel("End").fill("10:15");
    await admin.getByRole("button", { name: "Search", exact: true }).click();
    await admin.getByRole("heading", { name: "Teachers", exact: true }).waitFor();
    recorded.findFreeTeachers = await text(admin.locator("section[aria-labelledby=free-teachers]"));
    recorded.findFreeRooms = await text(admin.locator("section[aria-labelledby=free-rooms]"));
    await widths(admin, "find-free-busy");
    await admin.getByLabel("Start").fill("16:00");
    await admin.getByLabel("End").fill("17:00");
    await admin.getByRole("button", { name: "Search", exact: true }).click();
    await admin.waitForURL(/start=16/);
    await admin.getByRole("link", { name: /^Add make-up in / }).first().waitFor();
    recorded.findFreeLater = await text(admin.locator("section[aria-labelledby=free-teachers]")) + " || " + await text(admin.locator("section[aria-labelledby=free-rooms]"));
    await widths(admin, "find-free");

    // 2. Add make-up here opens the make-up form filled in with the time.
    await admin.getByRole("link", { name: /^Add make-up in / }).first().click();
    const dialog = admin.getByRole("dialog");
    await dialog.getByRole("heading", { name: "Add a make-up class" }).waitFor();
    assert.equal(await dialog.getByLabel("Start").inputValue(), "16:00", "start carried over");
    assert.equal(await dialog.getByLabel("End").inputValue(), "17:00", "end carried over");
    await admin.keyboard.press("Escape");

    // 3. With SYB busy on the lab, the substitute list says no teacher is free and lists both as busy with reasons.
    await admin.goto(`${origin}/routine/changes?date=${today}`);
    await admin.getByRole("button", { name: /^Substitute for SYN-4101 at / }).click();
    await dialog.getByRole("heading", { name: /^Substitute for SYN-4101 on / }).waitFor();
    await dialog.getByText("No teacher is free at this time.").waitFor();
    assert.equal(await dialog.getByRole("radio").count(), 0, "busy teachers cannot be chosen");
    recorded.substituteNoneFree = await text(dialog.locator("fieldset"));
    await dialog.screenshot({ path: `${output}/substitute-none-free.png` });
    await admin.keyboard.press("Escape");

    // 4. Cancel the lab; SYB is now free and listed first. Then Suggest times for the lab's make-up next week.
    await admin.getByRole("button", { name: /^Cancel SYN-4102 at / }).click();
    await dialog.getByRole("radio", { name: "Teacher unavailable" }).check();
    await dialog.getByRole("textbox", { name: /^Note/ }).fill("Both lab teachers at a synthetic workshop");
    await dialog.getByRole("button", { name: "Cancel this class" }).click();
    await notice(admin);
    await admin.getByRole("button", { name: /^Substitute for SYN-4101 at / }).click();
    await dialog.getByRole("radio").first().waitFor();
    recorded.substituteList = await text(dialog.locator("fieldset"));
    await dialog.getByRole("radio", { name: /SYB Synthetic Teacher B/ }).check();
    await dialog.getByRole("textbox", { name: /^Note/ }).fill("SYA at a synthetic exam board");
    await settleChecks(admin);
    await fits(admin, "substitute dialog", () => dialog.screenshot({ path: `${output}/substitute-dialog-${admin.viewportSize()?.width}.png` }));
    await dialog.getByRole("button", { name: "Save change" }).click();
    await notice(admin);
    await admin.getByRole("button", { name: "Add make-up for SYN-4102" }).click();
    await dialog.getByRole("heading", { name: "Add a make-up class" }).waitFor();
    await dialog.getByLabel("Date").fill(nextWeek);
    await dialog.getByRole("button", { name: "Suggest times" }).click();
    // The full 150-minute lab does not fit around the routine and the break; the skipped starts say why.
    await dialog.getByText(/^No 150-minute start fits/).waitFor();
    recorded.noFit = await text(dialog.getByText(/^No 150-minute start fits/));
    await dialog.getByText(/^Not offered/).click();
    recorded.notOffered = await text(dialog.locator("details"));
    await dialog.screenshot({ path: `${output}/suggested-none.png` });
    await dialog.getByLabel("Date").fill(openDay);
    const use = dialog.getByRole("button", { name: /^Use / }).first();
    await use.waitFor();
    recorded.firstSlot = (await use.getAttribute("aria-label")) ?? "";
    recorded.suggestions = await text(dialog.getByRole("region", { name: "Suggested times" }));
    await fits(admin, "suggested times", () => dialog.screenshot({ path: `${output}/suggested-times-${admin.viewportSize()?.width}.png` }));
    await use.click();
    assert.ok((await dialog.getByLabel("Start").inputValue()).length > 0, "Use fills the start time");
    recorded.makeupStart = await dialog.getByLabel("Start").inputValue();
    recorded.makeupCheck = await settleChecks(admin);
    await dialog.getByRole("button", { name: "Save change" }).click();
    await notice(admin);

    // 5. Change notice: screen, A4 print and CSV, then one page per batch.
    await admin.getByRole("link", { name: "Change notice", exact: true }).click();
    await admin.getByRole("heading", { name: "Change notice", exact: true }).waitFor();
    await admin.getByLabel(/^To/).fill(nextWeek);
    await admin.getByRole("button", { name: "Show", exact: true }).click();
    await admin.waitForURL(/to=/);
    const table = admin.getByRole("region", { name: "Changes" }).first();
    for (const kind of ["Substitute", "Cancelled", "Make-up"]) await table.getByText(kind, { exact: true }).first().waitFor();
    await widths(admin, "notice");
    await admin.emulateMedia({ media: "print" });
    await admin.screenshot({ path: `${output}/notice-print.png`, fullPage: true });
    await admin.pdf({ path: `${output}/notice-a4.pdf`, format: "A4", preferCSSPageSize: true, printBackground: true });
    await admin.emulateMedia({ media: "screen" });
    const csvHref = await admin.getByRole("link", { name: "Download CSV" }).getAttribute("href");
    const csv = await admin.request.get(`${origin}${csvHref}`);
    assert.equal(csv.status(), 200);
    assert.match(csv.headers()["content-disposition"] ?? "", /attachment/);
    recorded.csv = (await csv.text()).split("\n").slice(0, 4).join(" | ");
    await admin.getByLabel("One page per batch").check();
    await admin.getByRole("button", { name: "Show", exact: true }).click();
    await admin.waitForURL(/pages=batch/);
    recorded.batchSheets = String(await admin.locator("section[aria-label^='Class change notice, ']").count());
    assert.ok(Number(recorded.batchSheets) >= 2, "one sheet per batch");
    await admin.emulateMedia({ media: "print" });
    await admin.pdf({ path: `${output}/notice-per-batch-a4.pdf`, format: "A4", preferCSSPageSize: true, printBackground: true });
    await admin.emulateMedia({ media: "screen" });

    // 6. The substitute records today's covered class as extra load from My routine.
    const substitute = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await substitute.goto(`${controlOrigin}/substitute`);
    await substitute.goto(`${origin}/my-routine`);
    const past = substitute.getByRole("region", { name: /Make-ups and covered classes, past 14 days/ });
    await past.getByText("SYN-4101", { exact: false }).first().waitFor();
    await widths(substitute, "my-routine-past");
    await past.getByRole("link", { name: "Record as extra load" }).first().click();
    await substitute.getByRole("heading", { name: "Record a class change as extra load" }).waitFor();
    recorded.claimPanel = await text(substitute.getByRole("region", { name: "Record a class change as extra load" }));
    await widths(substitute, "extra-load-claim");
    await substitute.getByRole("button", { name: "Record as extra load" }).click();
    await substitute.locator('p[role="status"]').first().waitFor();
    recorded.claim = await text(substitute.locator('p[role="status"]').first());
    await substitute.getByRole("region", { name: "Recorded extra classes" }).getByText("Substitute", { exact: true }).waitFor();
    await substitute.goto(`${origin}/my-routine`);
    await past.getByText("Recorded as extra load.").first().waitFor();
    await substitute.goto(`${origin}/extra-load?change=999999`);
    await substitute.getByText(/cannot be recorded as extra load/).waitFor();
    recorded.claimRefused = await text(substitute.getByText(/cannot be recorded as extra load/).locator(".."));
    await axeAt(substitute, "claim refused");

    // 7. Withdrawing the claimed substitute is refused.
    await admin.goto(`${origin}/routine/changes?date=${today}`);
    await admin.getByRole("button", { name: /^Withdraw substitute for SYN-4101/ }).click();
    await dialog.getByRole("textbox", { name: /^Reason for withdrawing/ }).fill("Testing the extra-load guard");
    await dialog.getByRole("button", { name: "Withdraw change" }).click();
    await admin.getByText(/is recorded as extra load/).first().waitFor();
    recorded.withdrawRefused = await text(admin.getByText(/is recorded as extra load/).first());
    console.log(JSON.stringify({ rut05b: "passed", today, nextWeek, openDay, recorded }, null, 2));
  } catch (error) {
    // Keep the state that failed for diagnosis.
    for (const [index, page] of browser.contexts().flatMap(c => c.pages()).entries()) await page.screenshot({ path: `${output}/failure-${index}.png`, fullPage: true }).catch(() => {});
    console.log(JSON.stringify({ rut05b: "failed", recorded }, null, 2));
    throw error;
  } finally {
    await browser.close();
  }
}

const weekBefore = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d - 7)).toISOString().slice(0, 10); };

async function checkSchedule(group: number) {
  const output = ".tmp/att-03b/browser";
  await mkdir(output, { recursive: true });
  const browser = await chromium.launch({ channel: "msedge" });
  const axeAt = async (page: import("playwright").Page, label: string) => {
    await page.addScriptTag({ path: requireFromRepo.resolve("axe-core/axe.min.js") });
    const violations = await page.evaluate(async () => {
      const axe = (window as Window & { axe?: { run: (node: Document, options: unknown) => Promise<{ violations: Array<{ id: string; nodes: Array<{ target: unknown; failureSummary?: string }> }> }> } }).axe!;
      return (await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa"] })).violations
        .map(item => ({ id: item.id, nodes: item.nodes.map(node => `${JSON.stringify(node.target)} ${node.failureSummary ?? ""}`) }));
    });
    assert.deepEqual(violations, [], `${label} accessibility: ${JSON.stringify(violations)}`);
  };
  const widths = async (page: import("playwright").Page, name: string, full = true) => {
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${name} overflows at ${width}px`);
      await axeAt(page, `${name} ${width}px`);
      await page.screenshot({ path: `${output}/${name}-${width}.png`, fullPage: full });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  };
  const status = (page: import("playwright").Page, text: RegExp) => page.getByRole("status").filter({ hasText: text }).first().waitFor();
  try {
    // 1. Start from Today: the form is filled and nothing is written until Create.
    const teacher = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await teacher.goto(`${controlOrigin}/teacher`);
    await teacher.getByRole("link", { name: /Start roll-call for SYN-4102/ }).click();
    await teacher.getByText("Routine class today", { exact: false }).waitFor();
    assert.equal(await teacher.locator('input[name="classDate"]').inputValue(), dhakaToday());
    const routineChoice = teacher.getByRole("radio", { name: /Routine · / }).first();
    await routineChoice.waitFor();
    assert.equal(await routineChoice.isChecked(), true, "the Today class is preselected");
    await teacher.waitForFunction(() => document.activeElement?.textContent === "Create and open roll-call", undefined, { timeout: 5000 }).catch(async () => {
      const state = await teacher.evaluate(() => ({ active: document.activeElement?.outerHTML.slice(0, 160), disabled: (Array.from(document.querySelectorAll("button")).find(b => b.textContent === "Create and open roll-call") as HTMLButtonElement | undefined)?.disabled }));
      throw new Error(`prefilled form should focus Create: ${JSON.stringify(state)}`);
    });
    await widths(teacher, "today-prefill");
    await teacher.getByRole("button", { name: "Create and open roll-call" }).click();
    await status(teacher, /every student marked present/);
    await teacher.waitForFunction(() => document.activeElement?.id === "roll-call");
    await teacher.getByText(/^Routine · /).first().waitFor();
    const mark = teacher.getByRole("radiogroup", { name: /^Attendance for Synthetic Student One/ });
    assert.equal(await mark.getByRole("radio", { name: /Present/ }).getAttribute("aria-checked"), "true", "new sessions start Present");

    // 2. Marking: buttons, keyboard arrows, live count, search.
    await mark.getByRole("radio", { name: /Absent/ }).click();
    await teacher.getByText("1 unsaved change", { exact: true }).waitFor();
    const changed = teacher.getByRole("radiogroup", { name: /changed from Present/ });
    await changed.getByRole("radio", { name: /Absent/ }).press("ArrowRight");
    assert.equal(await changed.getByRole("radio", { name: /Late/ }).getAttribute("aria-checked"), "true", "arrow keys move and select");
    await teacher.waitForFunction(() => document.activeElement?.textContent?.includes("Late"));
    await teacher.getByLabel("Find a student").fill("no such student");
    await teacher.getByText(/No student matches/).waitFor();
    await teacher.getByText("Showing 0 of 1", { exact: false }).waitFor();
    await teacher.getByRole("button", { name: "Clear" }).click();
    await teacher.getByText("Showing 1 of 1", { exact: false }).waitFor();
    await widths(teacher, "marking-unsaved");

    // 3. Unsaved-changes guard on an in-page link; cancelling keeps the mark.
    const before = teacher.url();
    await teacher.getByRole("link", { name: "My classes" }).click();
    await teacher.getByRole("dialog").getByRole("heading", { name: "Leave without saving?" }).waitFor();
    await axeAt(teacher, "unsaved guard");
    await teacher.getByRole("dialog").screenshot({ path: `${output}/unsaved-guard.png` });
    await teacher.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    assert.equal(teacher.url(), before, "cancelling stays on the class");
    await teacher.getByText("1 unsaved change", { exact: true }).waitFor();
    // A mark is saved even while search hides that student.
    await teacher.getByLabel("Find a student").fill("no such student");
    await teacher.getByText("Showing 0 of 1", { exact: false }).waitFor();
    await teacher.getByRole("button", { name: "Save draft" }).click();
    await status(teacher, /Attendance saved for 1 changed student/);
    await teacher.getByRole("button", { name: "Clear" }).click();
    assert.equal(await teacher.getByRole("radiogroup", { name: /^Attendance for Synthetic Student One/ }).getByRole("radio", { name: /Late/ }).getAttribute("aria-checked"), "true", "the hidden student's mark was saved");
    // The polite announcement is debounced; it settles on the saved counts with nothing unsaved.
    await teacher.locator('[aria-live="polite"]').filter({ hasText: /^Present 0, Absent 0, Late 1, Excused 0$/ }).first().waitFor({ timeout: 5000 });
    assert.equal(await teacher.locator(".font-semibold", { hasText: /unsaved change/ }).filter({ visible: true }).count(), 0, "nothing is left unsaved");

    // 4. Edit details: routine → unscheduled, validated and kept in history.
    await teacher.getByRole("button", { name: "Edit details" }).click();
    const details = teacher.getByRole("dialog");
    await details.getByRole("heading", { name: /Edit details/ }).waitFor();
    await details.getByRole("radio", { name: /Unscheduled class/ }).check();
    await details.getByLabel("Kind").selectOption("extra");
    await details.getByRole("button", { name: "Save details" }).click();
    await details.getByRole("alert").filter({ hasText: /reason/ }).waitFor();
    await axeAt(teacher, "details dialog with error");
    await details.screenshot({ path: `${output}/details-dialog-error.png` });
    await details.getByRole("textbox", { name: /^Reason/ }).fill("Extra revision class before the lab test");
    await details.getByRole("button", { name: "Save details" }).click();
    await status(teacher, /Session details saved/);
    await teacher.getByText("Unscheduled · Extra — Extra revision class before the lab test").first().waitFor();
    await teacher.getByText("Session history").click();
    await teacher.getByText(/Details changed · Synthetic Teacher A/).waitFor();
    await teacher.getByText(/Schedule: Routine · .* → Unscheduled · Extra/).waitFor();
    await widths(teacher, "details-history");

    // 5. Phone marking with the pinned bar.
    await teacher.setViewportSize({ width: 390, height: 844 });
    await teacher.getByRole("radiogroup", { name: /^Attendance for Synthetic Student One/ }).getByRole("radio", { name: /Present/ }).click();
    const pinnedSave = teacher.getByRole("button", { name: "Save", exact: true });
    await pinnedSave.waitFor();
    const box = await pinnedSave.boundingBox();
    assert.ok(box && box.height >= 44, "pinned Save is a 44 px target");
    await teacher.screenshot({ path: `${output}/phone-pinned-390.png` });
    await teacher.setViewportSize({ width: 320, height: 700 });
    assert.equal(await teacher.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "no overflow at 320px");
    await teacher.screenshot({ path: `${output}/phone-pinned-320.png` });
    await pinnedSave.click();
    await status(teacher, /Attendance saved/);
    await teacher.setViewportSize({ width: 1440, height: 900 });

    // 6. Administrator: holiday confirmation and phase suggestion from the calendar.
    const admin = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await admin.goto(`${controlOrigin}/sign-in`);
    await admin.getByRole("heading", { name: "Find a course", exact: true }).waitFor();
    await admin.goto(`${origin}/attendance?group=${group}`);
    const holiday = weekBefore(dhakaToday());
    // The controlled date field can be reset by hydration; fill again until the calendar notice appears.
    const notice = admin.getByText("Regular classes suspended on", { exact: false });
    for (let attempt = 0; attempt < 10 && !await notice.isVisible(); attempt++) {
      await admin.getByLabel("Date", { exact: true }).fill(holiday);
      await notice.waitFor({ timeout: 1000 }).catch(() => undefined);
    }
    await notice.waitFor({ timeout: 5000 })
      .catch(async error => { await admin.screenshot({ path: `${output}/failure-holiday.png`, fullPage: true }); throw error; });
    await admin.getByText("Synthetic holiday", { exact: false }).waitFor();
    await admin.getByText("Suggested from the calendar: after midterm exams", { exact: false }).waitFor();
    assert.equal(await admin.getByLabel("Phase").inputValue(), "final", "phase follows the calendar suggestion");
    const createButton = admin.getByRole("button", { name: "Create and open roll-call" });
    assert.equal(await createButton.isDisabled(), true, "a closure needs confirmation");
    await widths(admin, "holiday-confirmation", false);
    await admin.getByLabel("Hold this class anyway").check();
    assert.equal(await createButton.isDisabled(), false);
    await createButton.click();
    await status(admin, /every student marked present/);
    await admin.getByText("Session history").click();
    await admin.getByText("Held anyway: Regular classes suspended").waitFor();
    await widths(admin, "holiday-created");
    console.log("ATT-03B browser: Today prefill and one-press create, Present default, status buttons with arrow keys, live count, search, saving a student hidden by search, unsaved guard, Edit details with validation and history, pinned phone bar at 390/320, holiday confirmation and calendar phase suggestion, axe and 1440/390/320 checks passed.");
  } finally { await browser.close(); }
}

async function checkLifecycle(group: number, matchedSession: number) {
  const output = ".tmp/att-03a/browser";
  await mkdir(output, { recursive: true });
  const browser = await chromium.launch({ channel: "msedge" });
  const axeAt = async (page: import("playwright").Page, label: string) => {
    await page.addScriptTag({ path: requireFromRepo.resolve("axe-core/axe.min.js") });
    const violations = await page.evaluate(async () => {
      const axe = (window as Window & { axe?: { run: (node: Document, options: unknown) => Promise<{ violations: Array<{ id: string; nodes: Array<{ target: unknown; failureSummary?: string }> }> }> } }).axe!;
      return (await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa"] })).violations
        .map(item => ({ id: item.id, nodes: item.nodes.map(node => `${JSON.stringify(node.target)} ${node.failureSummary ?? ""}`) }));
    });
    assert.deepEqual(violations, [], `${label} accessibility: ${JSON.stringify(violations)}`);
  };
  const widths = async (page: import("playwright").Page, name: string) => {
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${name} overflows at ${width}px`);
      await axeAt(page, `${name} ${width}px`);
      await page.screenshot({ path: `${output}/${name}-${width}.png`, fullPage: true });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  };
  const status = (page: import("playwright").Page, text: RegExp) => page.getByRole("status").filter({ hasText: text }).first().waitFor();
  const reason = async (page: import("playwright").Page, trigger: string, confirm: string, text: string) => {
    await page.getByRole("button", { name: trigger, exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    await page.waitForFunction(() => document.activeElement?.id === "reason-text");
    if (text) await dialog.getByRole("textbox").fill(text);
    await dialog.getByRole("button", { name: confirm, exact: true }).click();
  };
  try {
    const teacher = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await teacher.goto(`${controlOrigin}/teacher`);
    await teacher.getByRole("link", { name: /Open roll-call for SYN-4101/ }).click();
    await teacher.getByText("Not submitted yet.").waitFor();
    await widths(teacher, "teacher-draft");
    await teacher.getByRole("button", { name: "Mark all present" }).click();
    await teacher.getByText(/unsaved, was/).filter({ visible: true }).first().waitFor();
    await teacher.getByRole("button", { name: "Submit roll-call" }).click();
    await status(teacher, /Roll-call submitted/);
    await teacher.getByText(/Last submitted by Synthetic Teacher A/).waitFor();
    assert.equal(await teacher.getByRole("radiogroup", { name: /^Attendance for / }).count(), 0, "a submitted roll-call is read-only");
    assert.equal(await teacher.getByRole("button", { name: "Lock", exact: true }).count(), 0, "teachers are not offered Lock");
    assert.equal(await teacher.getByRole("button", { name: "Delete draft" }).count(), 0);
    await widths(teacher, "teacher-submitted");

    // Reason dialog: keyboard focus, validation, Escape returns focus to the trigger.
    await teacher.getByRole("button", { name: "Reopen for correction" }).focus();
    await teacher.keyboard.press("Enter");
    await teacher.getByRole("dialog").waitFor();
    await teacher.waitForFunction(() => document.activeElement?.id === "reason-text");
    await teacher.keyboard.press("Escape");
    await teacher.waitForFunction(() => document.activeElement?.textContent === "Reopen for correction");
    await reason(teacher, "Reopen for correction", "Reopen session", "");
    await teacher.getByRole("alert").filter({ hasText: "Enter at least 3 characters." }).waitFor();
    await axeAt(teacher, "reason dialog with error");
    await teacher.getByRole("dialog").screenshot({ path: `${output}/reason-dialog-error.png` });
    await teacher.getByRole("dialog").getByRole("textbox").fill("Visiting student arrived within ten minutes");
    await teacher.getByRole("dialog").getByRole("button", { name: "Reopen session", exact: true }).click();
    await status(teacher, /Session reopened for correction/);
    await teacher.getByText("Reason for correction:").waitFor();
    await teacher.getByRole("radiogroup", { name: "Attendance for Synthetic Visiting Student" }).getByRole("radio", { name: /Late/ }).click();
    await teacher.getByText("unsaved, was Present").filter({ visible: true }).first().waitFor();
    await widths(teacher, "teacher-reopened");
    await teacher.getByRole("button", { name: "Resubmit" }).click();
    await status(teacher, /Roll-call submitted/);
    await teacher.getByText("Session history").click();
    await teacher.getByText(/Resubmitted · Synthetic Teacher A/).waitFor();
    await teacher.getByText(/Reopened for correction · Synthetic Teacher A/).waitFor();
    await teacher.getByText("Reason: Visiting student arrived within ten minutes").waitFor();
    await teacher.getByText(/Present → Late/).waitFor();
    await widths(teacher, "teacher-history");

    // A second dated session for lock-all.
    await teacher.getByRole("button", { name: /final/ }).click();
    await teacher.getByRole("button", { name: "Submit roll-call" }).click();
    await status(teacher, /Roll-call submitted/);

    const admin = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await admin.goto(`${controlOrigin}/sign-in`);
    await admin.goto(`${origin}/attendance?group=${group}&session=${matchedSession}`);
    await admin.getByRole("button", { name: "Lock all submitted (2)" }).waitFor();
    await reason(admin, "Lock", "Lock session", "Checked against the paper register");
    await status(admin, /Session locked/);
    await admin.getByText(/Locked by Synthetic Admin/).waitFor();
    await widths(admin, "reviewer-locked");

    await teacher.reload();
    await teacher.getByRole("button", { name: /midterm/ }).click();
    await teacher.getByText("Only an attendance reviewer can reopen or void a locked session.").waitFor();
    assert.equal(await teacher.getByRole("button", { name: "Reopen for correction" }).count(), 0);
    await widths(teacher, "teacher-locked");

    await reason(admin, "Void session", "Void session", "Class was recorded against the wrong slot");
    await status(admin, /Session voided/);
    await admin.getByText("Reason voided:").waitFor();
    await widths(admin, "reviewer-voided");
    await reason(admin, "Restore", "Restore session", "Voided by mistake");
    await status(admin, /Session restored as reopened/);
    await admin.getByText("Reason for correction:").waitFor();

    await admin.getByRole("button", { name: "Lock all submitted (1)" }).click();
    await admin.getByRole("dialog").getByRole("heading", { name: "Lock 1 submitted session(s)?" }).waitFor();
    await admin.getByRole("dialog").getByText("1 submitted", { exact: true }).waitFor();
    await admin.getByRole("dialog").getByText(/1 reopened/).first().waitFor();
    await axeAt(admin, "lock-all dialog");
    await admin.getByRole("dialog").screenshot({ path: `${output}/lock-all-dialog.png` });
    await admin.getByRole("dialog").getByRole("button", { name: "Lock 1 session(s)" }).click();
    await status(admin, /1 submitted session\(s\) locked/);
    await admin.getByText(/session\(s\) not yet submitted/).waitFor();
    await widths(admin, "reviewer-after-lock-all");
    console.log("ATT-03A browser: teacher submit, read-only state, keyboard reason dialog with validation and Escape, reopen/correction/resubmit, history, reviewer lock, teacher locked view, void, restore, lock-all confirmation, axe and 1440/390/320 checks passed.");
  } finally { await browser.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
