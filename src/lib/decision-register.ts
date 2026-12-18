/**
 * SET-01C (#14) — Pure, database-free rules for the Actionable Institutional
 * Decision Register (D-4, D-5, D-7).
 */
import { parseExpectedRevision } from "./institution-profile";

export const DECISION_CATEGORIES = ["blocking", "operational"] as const;
export type DecisionCategory = (typeof DECISION_CATEGORIES)[number];
export const DECISION_CATEGORY_LABELS: Record<DecisionCategory, string> = {
  blocking: "Blocking",
  operational: "Operational",
};

export const DECISION_STATUSES = ["open", "in_review", "decided", "deferred"] as const;
export type DecisionStatus = (typeof DECISION_STATUSES)[number];
export const DECISION_STATUS_LABELS: Record<DecisionStatus, string> = {
  open: "Open",
  in_review: "In review",
  decided: "Decided",
  deferred: "Deferred",
};

export const DECISION_MODULES = [
  "routine",
  "teachers",
  "rooms",
  "batches",
  "courses",
  "attendance",
  "workload",
  "extra_load",
  "external_commitments",
  "publications",
  "calendar",
  "leave",
  "certificates",
  "settings",
  "access",
  "deployment",
] as const;
export type DecisionModule = (typeof DECISION_MODULES)[number];

export const DECISION_MODULE_LABELS: Record<DecisionModule, string> = {
  routine: "Routine",
  teachers: "Teachers",
  rooms: "Rooms",
  batches: "Batches",
  courses: "Courses",
  attendance: "Attendance",
  workload: "Workload",
  extra_load: "Extra load",
  external_commitments: "Cross-dept commitments",
  publications: "Publications",
  calendar: "Calendar",
  leave: "Leave",
  certificates: "Certificates",
  settings: "Settings",
  access: "Users & roles",
  deployment: "Deployment",
};

export const DECISION_CODE_RE = /^[A-Z0-9][A-Z0-9-]{1,23}$/;
export const DECISION_TITLE_MIN = 3;
export const DECISION_TITLE_MAX = 240;
export const DECISION_OWNER_MAX = 120;
export const DECISION_ASSUMPTION_MAX = 1000;
export const DECISION_EVIDENCE_MAX = 2000;
export const DECISION_TEXT_MAX = 2000;
export const DECISION_REASON_MAX = 500;

export interface DecisionRowView {
  id: number;
  code: string;
  category: DecisionCategory;
  title: string;
  status: DecisionStatus;
  ownerName: string | null;
  currentAssumption: string | null;
  evidence: string | null;
  decisionText: string | null;
  effectiveTermId: number | null;
  effectiveTermName: string | null;
  affectedModules: DecisionModule[];
  decidedByName: string | null;
  decidedAt: string | null;
  sortOrder: number;
  revision: number;
  archivedAt: string | null;
  archivedByName: string | null;
  updatedAt: string;
  updatedByName: string | null;
}

export interface DecisionCreateInput {
  code: unknown;
  category: unknown;
  title: unknown;
  status?: unknown;
  ownerName?: unknown;
  currentAssumption?: unknown;
  evidence?: unknown;
  decisionText?: unknown;
  effectiveTermId?: unknown;
  affectedModules?: unknown;
}

export interface ValidDecisionFields {
  category: DecisionCategory;
  title: string;
  status: DecisionStatus;
  ownerName: string | null;
  currentAssumption: string | null;
  evidence: string | null;
  decisionText: string | null;
  effectiveTermId: number | null;
  affectedModules: DecisionModule[];
}

export interface ValidDecisionCreate extends ValidDecisionFields {
  code: string;
}

export interface DecisionUpdateInput extends Omit<DecisionCreateInput, "code"> {
  id: unknown;
  expectedRevision: unknown;
  changeReason?: unknown;
}

export interface ValidDecisionUpdate extends ValidDecisionFields {
  id: number;
  expectedRevision: number;
  changeReason: string | null;
}

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; errors: Record<string, string[]> };

const hasSingleLineControl = (s: string) => /[\u0000-\u001f\u007f]/.test(s);
const hasMultiLineControl = (s: string) => /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s);

export function normalizeDecisionCode(raw: unknown): string {
  return typeof raw === "string" ? raw.trim().toUpperCase() : "";
}

function cleanSingleLine(raw: unknown): string {
  return typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
}

function cleanMultiLine(raw: unknown): string {
  return typeof raw === "string" ? raw.trim().replace(/\r\n?/g, "\n") : "";
}

function parseOptionalTermId(raw: unknown): { ok: true; value: number | null } | { ok: false } {
  if (raw == null || raw === "" || raw === "none") return { ok: true, value: null };
  if (typeof raw === "number" && Number.isSafeInteger(raw) && raw >= 1) return { ok: true, value: raw };
  if (typeof raw === "string" && /^[1-9]\d{0,9}$/.test(raw.trim())) return { ok: true, value: Number(raw.trim()) };
  return { ok: false };
}

function parseModules(raw: unknown): { ok: true; value: DecisionModule[] } | { ok: false } {
  if (raw == null) return { ok: true, value: [] };
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === "string"
      ? raw.split(",").map((s) => s.trim()).filter(Boolean)
      : null;
  if (!list) return { ok: false };
  const allowed = new Set<string>(DECISION_MODULES);
  const out: DecisionModule[] = [];
  for (const item of list) {
    if (typeof item !== "string" || !allowed.has(item)) return { ok: false };
    if (!out.includes(item as DecisionModule)) out.push(item as DecisionModule);
  }
  // Keep deterministic canonical ordering matching DECISION_MODULES.
  out.sort((a, b) => DECISION_MODULES.indexOf(a) - DECISION_MODULES.indexOf(b));
  return { ok: true, value: out };
}

function validateSharedFields(
  input: Omit<DecisionCreateInput, "code">,
  errors: Record<string, string[]>,
): ValidDecisionFields {
  const add = (field: string, msg: string) => { (errors[field] ??= []).push(msg); };

  const category = typeof input.category === "string" && (DECISION_CATEGORIES as readonly string[]).includes(input.category)
    ? (input.category as DecisionCategory)
    : null;
  if (!category) add("category", "Choose either Blocking or Operational.");

  const rawStatus = input.status == null || input.status === "" ? "open" : input.status;
  const status = typeof rawStatus === "string" && (DECISION_STATUSES as readonly string[]).includes(rawStatus)
    ? (rawStatus as DecisionStatus)
    : null;
  if (!status) add("status", "Choose a valid decision status (Open, In review, Decided, or Deferred).");

  const title = cleanSingleLine(input.title);
  if (title.length < DECISION_TITLE_MIN) add("title", `Title must be at least ${DECISION_TITLE_MIN} characters.`);
  else if (title.length > DECISION_TITLE_MAX) add("title", `Title must be ${DECISION_TITLE_MAX} characters or fewer.`);
  else if (hasSingleLineControl(title)) add("title", "Title contains unsupported characters.");

  let ownerName: string | null = null;
  if (input.ownerName != null && input.ownerName !== "") {
    if (typeof input.ownerName !== "string") add("ownerName", "Owner must be plain text.");
    else {
      const val = cleanSingleLine(input.ownerName);
      if (val.length > DECISION_OWNER_MAX) add("ownerName", `Owner must be ${DECISION_OWNER_MAX} characters or fewer.`);
      else if (hasSingleLineControl(val)) add("ownerName", "Owner contains unsupported characters.");
      else ownerName = val || null;
    }
  }

  const checkMultiline = (field: string, raw: unknown, label: string, max: number): string | null => {
    if (raw == null || raw === "") return null;
    if (typeof raw !== "string") { add(field, `${label} must be plain text.`); return null; }
    const val = cleanMultiLine(raw);
    if (!val) return null;
    if (val.length > max) { add(field, `${label} must be ${max} characters or fewer.`); return null; }
    if (hasMultiLineControl(val)) { add(field, `${label} contains unsupported control characters.`); return null; }
    return val;
  };

  const currentAssumption = checkMultiline("currentAssumption", input.currentAssumption, "Current assumption", DECISION_ASSUMPTION_MAX);
  const evidence = checkMultiline("evidence", input.evidence, "Evidence", DECISION_EVIDENCE_MAX);
  const decisionText = checkMultiline("decisionText", input.decisionText, "Recorded decision", DECISION_TEXT_MAX);

  const termParsed = parseOptionalTermId(input.effectiveTermId);
  if (!termParsed.ok) add("effectiveTermId", "Choose a valid effective term or leave it unset.");

  const modsParsed = parseModules(input.affectedModules);
  if (!modsParsed.ok) add("affectedModules", "Choose only valid portal modules.");

  // D-4 decision completeness invariant: cannot mark Decided without named owner, evidence, and decision text.
  if (status === "decided") {
    if (!ownerName) add("ownerName", "Name the decision owner or authority before marking this item Decided.");
    if (!evidence) add("evidence", "Record the supporting source or evidence before marking this item Decided.");
    if (!decisionText) add("decisionText", "Record the confirmed decision before marking this item Decided.");
  }

  return {
    category: category ?? "blocking",
    title,
    status: status ?? "open",
    ownerName,
    currentAssumption,
    evidence,
    decisionText,
    effectiveTermId: termParsed.ok ? termParsed.value : null,
    affectedModules: modsParsed.ok ? modsParsed.value : [],
  };
}

export function validateDecisionCreate(input: DecisionCreateInput): ValidationResult<ValidDecisionCreate> {
  const errors: Record<string, string[]> = {};
  const code = normalizeDecisionCode(input.code);
  if (!DECISION_CODE_RE.test(code)) {
    errors.code = ["Use 2–24 uppercase letters, digits, or hyphens (for example DEC-13 or OPS-10)."];
  }
  const shared = validateSharedFields(input, errors);
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: { code, ...shared } };
}

export function validateDecisionUpdate(
  input: DecisionUpdateInput,
  currentStatus: DecisionStatus,
): ValidationResult<ValidDecisionUpdate> {
  const errors: Record<string, string[]> = {};
  const id = parseExpectedRevision(input.id);
  if (id == null) (errors.form ??= []).push("Decision identifier is invalid.");
  const expectedRevision = parseExpectedRevision(input.expectedRevision);
  if (expectedRevision == null) (errors.form ??= []).push("Refresh the page and try again (missing decision revision).");

  const shared = validateSharedFields(input, errors);

  let changeReason: string | null = null;
  if (input.changeReason != null && input.changeReason !== "") {
    if (typeof input.changeReason !== "string") (errors.changeReason ??= []).push("Change reason must be plain text.");
    else {
      const val = cleanMultiLine(input.changeReason);
      if (val.length > DECISION_REASON_MAX) (errors.changeReason ??= []).push(`Keep the reason to ${DECISION_REASON_MAX} characters or fewer.`);
      else if (hasMultiLineControl(val)) (errors.changeReason ??= []).push("Reason contains unsupported control characters.");
      else changeReason = val || null;
    }
  }

  // D-4 reopen rule: moving a Decided item back out of Decided requires a recorded audit reason.
  if (currentStatus === "decided" && shared.status !== "decided" && !changeReason) {
    (errors.changeReason ??= []).push("Enter a reason (1–500 characters) before reopening or deferring a decided item.");
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      id: id!,
      expectedRevision: expectedRevision!,
      changeReason,
      ...shared,
    },
  };
}

export function validateArchiveDecision(input: {
  id: unknown;
  archive: unknown;
  reason?: unknown;
  expectedRevision: unknown;
}): ValidationResult<{ id: number; archive: boolean; reason: string | null; expectedRevision: number }> {
  const errors: Record<string, string[]> = {};
  const id = parseExpectedRevision(input.id);
  if (id == null) (errors.form ??= []).push("Decision identifier is invalid.");
  const expectedRevision = parseExpectedRevision(input.expectedRevision);
  if (expectedRevision == null) (errors.form ??= []).push("Refresh the page and try again (missing decision revision).");
  const archive = input.archive === true || input.archive === "true";

  let reason: string | null = null;
  if (input.reason != null && input.reason !== "") {
    if (typeof input.reason !== "string") (errors.reason ??= []).push("Reason must be plain text.");
    else {
      const val = cleanMultiLine(input.reason);
      if (val.length > DECISION_REASON_MAX) (errors.reason ??= []).push(`Keep the reason to ${DECISION_REASON_MAX} characters or fewer.`);
      else if (hasMultiLineControl(val)) (errors.reason ??= []).push("Reason contains unsupported control characters.");
      else reason = val || null;
    }
  }
  if (archive && !reason) {
    (errors.reason ??= []).push("Enter a reason (1–500 characters) explaining why this decision is being archived.");
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: { id: id!, archive, reason, expectedRevision: expectedRevision! } };
}

export function decisionHasChanges(
  current: Pick<
    DecisionRowView,
    "category" | "title" | "status" | "ownerName" | "currentAssumption" | "evidence" | "decisionText" | "effectiveTermId" | "affectedModules"
  >,
  next: ValidDecisionFields,
): boolean {
  if (
    current.category !== next.category
    || current.title !== next.title
    || current.status !== next.status
    || (current.ownerName ?? null) !== next.ownerName
    || (current.currentAssumption ?? null) !== next.currentAssumption
    || (current.evidence ?? null) !== next.evidence
    || (current.decisionText ?? null) !== next.decisionText
    || (current.effectiveTermId ?? null) !== next.effectiveTermId
  ) return true;
  if (current.affectedModules.length !== next.affectedModules.length) return true;
  return current.affectedModules.some((mod, index) => mod !== next.affectedModules[index]);
}

export interface DecisionFilters {
  category: "all" | DecisionCategory;
  status: "all" | DecisionStatus;
  module: "all" | DecisionModule;
  query: string;
  showArchived: boolean;
}

export function parseDecisionFilters(params: Record<string, string | string[] | undefined>): DecisionFilters {
  const first = (key: string) => {
    const v = params[key];
    return typeof v === "string" ? v.trim() : Array.isArray(v) && typeof v[0] === "string" ? v[0].trim() : "";
  };
  const cat = first("cat");
  const st = first("status");
  const mod = first("mod");
  return {
    category: (DECISION_CATEGORIES as readonly string[]).includes(cat) ? (cat as DecisionCategory) : "all",
    status: (DECISION_STATUSES as readonly string[]).includes(st) ? (st as DecisionStatus) : "all",
    module: (DECISION_MODULES as readonly string[]).includes(mod) ? (mod as DecisionModule) : "all",
    query: first("q").slice(0, 120),
    showArchived: first("archived") === "1",
  };
}

export function filterDecisions(rows: readonly DecisionRowView[], filters: DecisionFilters): DecisionRowView[] {
  const q = filters.query.toLowerCase();
  return rows.filter((row) => {
    if (!filters.showArchived && row.archivedAt != null) return false;
    if (filters.category !== "all" && row.category !== filters.category) return false;
    if (filters.status !== "all" && row.status !== filters.status) return false;
    if (filters.module !== "all" && !row.affectedModules.includes(filters.module)) return false;
    if (q) {
      const hay = [row.code, row.title, row.ownerName, row.currentAssumption, row.evidence, row.decisionText, row.effectiveTermName]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export interface DecisionSummaryCounts {
  activeTotal: number;
  archivedTotal: number;
  openBlocking: number;
  openOperational: number;
  inReview: number;
  decided: number;
  deferred: number;
}

export function summarizeDecisions(rows: readonly DecisionRowView[]): DecisionSummaryCounts {
  let activeTotal = 0, archivedTotal = 0, openBlocking = 0, openOperational = 0, inReview = 0, decided = 0, deferred = 0;
  for (const row of rows) {
    if (row.archivedAt != null) { archivedTotal++; continue; }
    activeTotal++;
    if (row.status === "open") {
      if (row.category === "blocking") openBlocking++;
      else openOperational++;
    } else if (row.status === "in_review") inReview++;
    else if (row.status === "decided") decided++;
    else if (row.status === "deferred") deferred++;
  }
  return { activeTotal, archivedTotal, openBlocking, openOperational, inReview, decided, deferred };
}

export const SETTINGS_TABS = ["profile", "policy", "decisions", "status"] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

export function parseSettingsTab(raw: string | string[] | undefined): SettingsTab {
  const val = typeof raw === "string" ? raw.trim() : Array.isArray(raw) ? (raw[0]?.trim() ?? "") : "";
  return (SETTINGS_TABS as readonly string[]).includes(val) ? (val as SettingsTab) : "profile";
}
