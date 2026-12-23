/**
 * DEP-01B1 D-8: at least one synthetic row in every table, on top of the shared fixture. The move
 * check fails if a table is empty, so a table added later must get a row here. It also holds what a
 * move could damage: records that today's triggers refuse, exact times, awkward text and large files.
 */
import { createHash, randomBytes } from "node:crypto";
import type { SafetyHandle } from "./database";
import { populateSpringFixture, populateSummerFixture } from "./fixture";

const sha = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
/** A tab, line breaks, a backslash and the text that COPY uses for an empty field. */
export const AWKWARD = 'Synthetic\ttab, "quotes", \\N, back\\slash,\r\nsecond line \u0995\u09cd\u09b7';
export const BANGLA = "\u09b8\u09bf\u09a8\u09cd\u09a5\u09c7\u099f\u09bf\u0995 \u09b6\u09bf\u0995\u09cd\u09b7\u09be\u09b0\u09cd\u09a5\u09c0";
/** The largest stored certificate background. Every byte value appears. */
export const LARGEST_FILE = 5 * 1024 * 1024;

export async function populateEveryTable(handle: SafetyHandle): Promise<void> {
  const summer = await populateSummerFixture(handle.db);
  const spring = await populateSpringFixture(handle.db, summer);
  const { termId: term, teacherIds: [teacherA, teacherB], mergedGroupId: group, adminUserId: admin, teacherUserId: teacher } = summer;
  const { cse } = summer.departmentIds;
  const hash = sha("synthetic");
  const add = async (table: string, row: Record<string, unknown>): Promise<number> => {
    const names = Object.keys(row);
    const { rows } = await handle.client.query<{ id: number }>(
      `insert into ${table} (${names.map((name) => `"${name}"`).join(", ")}) values (${names.map((_, index) => `$${index + 1}`).join(", ")}) returning *`, Object.values(row));
    return rows[0].id;
  };
  const meeting = Number((await handle.client.query<{ id: number }>("select min(id) as id from meetings where teaching_group_id = $1", [group])).rows[0].id);

  // Accounts. The open link and the tokens stay behind (D-5); the used link moves.
  await add("account_links", { user_id: teacher, purpose: "setup", token_hash: sha("used"), expires_at: "2026-06-05T00:00:00Z", used_at: "2026-06-02T00:00:00Z" });
  await add("account_links", { user_id: teacher, purpose: "reset", token_hash: sha("open"), expires_at: "2046-06-05T00:00:00Z", issued_by_user_id: admin });
  await add("auth_account", { id: "synthetic-google", account_id: "synthetic-subject", provider_id: "google", user_id: "synthetic-auth-user", access_token: "Synthetic-access", refresh_token: "Synthetic-refresh", id_token: "Synthetic-id", access_token_expires_at: "2026-06-05T00:00:00Z", scope: "openid" });
  await add("auth_verification", { id: "synthetic-verification", identifier: "synthetic", value: "Synthetic-state", expires_at: "2046-06-05T00:00:00Z" });

  // Terms, calendar, policy and publication.
  await add("academic_policy_versions", { term_id: term, version: 1, status: "approved", effective_from: "2026-06-01", extra_load_threshold_credits: "15.0", extra_class_rate: "200.00", theory_attendance_marks: "10.0", sessional_attendance_marks: "10.0", reason: "Synthetic first policy", proposed_by_user_id: admin, proposal_fingerprint: hash, decided_by_user_id: teacher, decided_at: "2026-06-01T00:00:00Z", decision_fingerprint: hash });
  await add("term_calendars", { term_id: term, teaching_start: "2026-06-07", teaching_end: "2026-09-20", teaching_source: "Synthetic notice" });
  await add("term_calendar_entries", { term_id: term, kind: "day_swap", title: "Synthetic swap", start_date: "2026-07-11", end_date: "2026-07-11", source: "Synthetic notice", follows_weekday: 1 });
  await add("term_rollovers", { source_term_id: term, target_term_id: spring.termId, actor_user_id: admin, reason: "Synthetic rollover", summary: JSON.stringify({ progressed: 1 }) });
  await add("routine_publication_requests", { term_id: spring.termId, status: "rejected", content_fingerprint: hash, change_summary: "Synthetic request", digest: "{}", submitted_by_user_id: admin, decided_by_user_id: teacher, decided_at: "2026-06-03T00:00:00Z", decision_note: "Synthetic refusal" });
  await add("room_unavailability", { room_id: 1, start_date: "2026-07-05", end_date: "2026-07-11", weekdays: "{0,2}", start_minutes: 540, end_minutes: 600, reason: "Synthetic repair" });
  await add("institution_logo_assets", { file_name: "synthetic.png", content_type: "image/png", byte_size: 4, width_px: 16, height_px: 16, sha256: hash, content: Buffer.from([0, 1, 254, 255]) });

  // Leave, with an awkward private reason and a removed attachment beside a stored one.
  const leaveType = await add("leave_types", { department_id: cse, name: "Synthetic leave", half_days: true });
  await add("leave_allowances", { leave_type_id: leaveType, year: 2026, days: "7.5", set_by_user_id: admin });
  const leave = await add("leave_requests", { teacher_id: teacherB, department_id: cse, leave_type_id: leaveType, first_date: "2026-07-06", last_date: "2026-07-06", half: "first", days: "0.5", reason: AWKWARD, recorded_by_user_id: admin });
  const pdf = Buffer.concat([Buffer.from("%PDF-1.7\n"), randomBytes(2048)]);
  await add("leave_attachments", { request_id: leave, file_name: "synthetic.pdf", content_type: "application/pdf", byte_size: pdf.length, sha256: sha(pdf), content: pdf, uploaded_by_user_id: admin });
  await add("leave_attachments", { request_id: leave, file_name: "removed.pdf", content_type: "application/pdf", byte_size: 10, sha256: hash, content: Buffer.alloc(0), uploaded_by_user_id: admin, removed_by_user_id: admin, removed_at: "2026-07-01T00:00:00Z" });

  // The make-up is stored before the cancelled class it replaces, and the counter is ahead of the records.
  await handle.exec(`insert into class_changes (id, term_id, kind, class_date, teaching_group_id, meeting_id, start_minutes, end_minutes, routine_copy, replaces_change_id, reason_category, note, recorded_by_user_id) values
    (1, ${term}, 'makeup', '2026-07-12', ${group}, null, 900, 975, null, 2, null, null, ${admin}),
    (2, ${term}, 'cancel', '2026-07-05', ${group}, ${meeting}, 540, 615, '{"room": "SX-101"}', null, 'other', 'Synthetic cancelled class', ${admin});
    select setval('class_changes_id_seq', 7)`);
  await add("class_change_rooms", { change_id: 1, room_id: 1 });
  await add("class_change_teachers", { change_id: 1, teacher_id: teacherA });

  const task = await add("personal_tasks", { user_id: teacher, title: "Synthetic task", due_date: "2026-07-05", repeat_kind: "weekly", repeat_weekdays: 5 });
  await add("personal_task_items", { task_id: task, position: 0, text: "Synthetic item", done: true });
  const duty = await add("duties", { department_id: cse, term_id: term, title: "Synthetic duty", due_date: "2026-07-05", created_by_user_id: admin });
  await add("duty_assignees", { duty_id: duty, teacher_id: teacherA });

  // Certificates, with the largest file.
  const image = randomBytes(LARGEST_FILE);
  for (let value = 0; value < 256; value++) image[value] = value;
  const file = await add("certificate_files", { department_id: cse, kind: "background", label: "Synthetic background", file_name: "large.png", content_type: "image/png", byte_size: image.length, width_px: 1200, height_px: 848, sha256: sha(image), content: image, uploaded_by_user_id: admin });
  const template = await add("certificate_templates", { department_id: cse, name: "Synthetic template", category: "academic", serial_prefix: "SYN", created_by_user_id: admin });
  const version = await add("certificate_template_versions", { template_id: template, version_number: 1, status: "active", background_file_id: file, layout: JSON.stringify({ z: 1, a: [1.50, null, BANGLA] }), created_by_user_id: admin, activated_by_user_id: admin, activated_at: "2026-06-03T00:00:00Z" });
  const bulk = await add("certificate_bulk_runs", { department_id: cse, template_id: template, template_version_id: version, title: "Synthetic run", source_kind: "csv", source_label: "synthetic.csv", issue_date: "2026-06-04", issued_count: 1, first_serial: "SYN-2026-0001", last_serial: "SYN-2026-0001", review_digest: hash, created_by_user_id: admin });
  const certificate = await add("issued_certificates", { department_id: cse, template_id: template, template_version_id: version, serial_number: "SYN-2026-0001", recipient_name: BANGLA, issue_date: "2026-06-04", field_values: "{}", issued_by_user_id: admin, bulk_run_id: bulk });
  await add("certificate_reprints", { certificate_id: certificate, reprinted_by_user_id: admin });
  await add("certificate_serial_counters", { department_id: cse, serial_prefix: "SYN", issue_year: 2026, last_number: 1 });

  // D-4: a batch record and a claim from before today's rules. Their triggers refuse both now.
  await handle.exec("alter table batch_term_placements disable trigger user; alter table extra_load_claims disable trigger user");
  await handle.exec("update batch_term_placements set semester = 9 where id = (select max(id) from batch_term_placements)");
  const payment = await add("extra_load_payment_batches", { term_id: term, batch_number: 1, title: "Synthetic payment", claim_count: 1, total_classes: 1, total_amount: "200.00", created_by_user_id: admin });
  const claim = await add("extra_load_claims", {
    term_id: term, claim_number: 1, source_kind: "recorded", teacher_id: teacherA, teacher_name_snapshot: "Synthetic Teacher A", period_from: "2026-07-04", period_to: "2026-07-04",
    class_count: 1, total_amount: "200.00", policy_version_summary: "Version 1", workload_units_snapshot: "16.00", content_fingerprint: hash, status: "in_payment",
    submitted_by_user_id: admin, reviewed_by_user_id: teacher, reviewed_at: "2026-07-05T00:00:00Z", approved_at: "2026-07-05T00:00:00Z", approved_fingerprint: hash, payment_batch_id: payment,
  });
  await handle.exec("alter table batch_term_placements enable trigger user; alter table extra_load_claims enable trigger user");
  await add("extra_load_claim_items", { claim_id: claim, extra_load_class_id: 1, class_date: "2026-07-04", start_minutes: 900, end_minutes: 975, course_code_snapshot: "SYN-4101", course_title_snapshot: "Synthetic Theory", batch_label_snapshot: "HSC 22B", rate: "200.00", policy_version: 1 });

  // Exact values, and rows whose stored order is not the order of their numbers.
  await handle.exec(`insert into audit_events (at, actor, actor_kind, action, entity, detail) values ('2026-01-01 00:00:00.123456+06', 'system', 'system', 'fixture.exact', 'database', 'null')`);
  await handle.client.query("update students set full_name = $1, home_department_label = '' where student_code = 'SYN-0002'", [BANGLA]);
  await handle.exec(`update teachers set full_name = full_name where id = ${teacherA}; update rooms set building = building where id = 1`);
}
