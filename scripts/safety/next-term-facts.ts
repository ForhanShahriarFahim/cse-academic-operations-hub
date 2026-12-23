/** TERM-01: the facts of the fact sheet (docs/specs/TERM-01/fact-sheet.html) as a file. Nothing is filled in for the owner. */
import { POLICY_FIELDS, validateStartingPolicy, validateTermFields } from "../../src/lib/term-records";

export interface NextTermFacts {
  name: string; academicYear: number; startDate: string; endDate: string; effectiveFrom?: string;
  /** The six starting-policy values, as text. */
  policy: Record<string, string>;
  /** Only batches that do not simply move up one semester. Semester 8 must be listed. */
  batches: Record<string, "repeat" | "hold" | "graduate">;
  /** For example "HSC-30B". */
  newBatches: string[];
}

const KEYS = ["name", "academicYear", "startDate", "endDate", "effectiveFrom", "policy", "batches", "newBatches"];
const BATCH = /^(HSC|DIPLOMA)-\S.*$/;

/** The facts, or what is missing or wrong with them. */
export function readFacts(text: string): { facts: NextTermFacts } | { problems: string[] } {
  let value: unknown;
  try { value = JSON.parse(text); } catch { return { problems: ["The facts file is not valid JSON."] }; }
  if (!value || typeof value !== "object" || Array.isArray(value)) return { problems: ["The facts file must hold one object."] };
  const facts = value as NextTermFacts, problems = Object.keys(value).filter((key) => !KEYS.includes(key)).map((key) => `"${key}" is not a known fact.`);
  const term = validateTermFields(value as Record<string, unknown>);
  if (!term.ok) problems.push(...Object.values(term.errors).flat());
  const policy = facts.policy && typeof facts.policy === "object" ? facts.policy : {};
  if (!validateStartingPolicy(policy).ok) problems.push(`"policy" needs a valid value for each of: ${POLICY_FIELDS.join(", ")}.`);
  if (!facts.batches || typeof facts.batches !== "object" || !Object.entries(facts.batches).every(([name, choice]) => BATCH.test(name) && ["repeat", "hold", "graduate"].includes(choice))) problems.push('"batches" needs entries such as "HSC-22B": "graduate", with repeat, hold or graduate.');
  if (!Array.isArray(facts.newBatches) || !facts.newBatches.every((name) => typeof name === "string" && BATCH.test(name)) || new Set(facts.newBatches).size !== facts.newBatches.length) problems.push('"newBatches" needs a list such as ["HSC-30B"], each batch once.');
  return problems.length ? { problems } : { facts };
}
