export interface ExtraLoadPolicy {
  theoryCreditHours: number;
  sessionalCreditHours: number;
  extraLoadThresholdCredits: number;
  extraClassRate: number;
  theoryAttendanceMarks: number;
  sessionalAttendanceMarks: number;
}

export const DEFAULT_ACADEMIC_POLICY: ExtraLoadPolicy = {
  theoryCreditHours: 3,
  sessionalCreditHours: 2,
  extraLoadThresholdCredits: 15,
  extraClassRate: 200,
  theoryAttendanceMarks: 10,
  sessionalAttendanceMarks: 5,
};

export function isExtraLoadEligible(workloadUnits: number, threshold: number) {
  return workloadUnits > threshold;
}

export function paymentForClasses(classCount: number, rate: number, amountOverride?: number | null) {
  return amountOverride == null ? classCount * rate : amountOverride;
}

const ONES = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function underThousand(value: number): string {
  if (value < 20) return ONES[value];
  if (value < 100) return `${TENS[Math.floor(value / 10)]}${value % 10 ? `-${ONES[value % 10]}` : ""}`;
  return `${ONES[Math.floor(value / 100)]} Hundred${value % 100 ? ` ${underThousand(value % 100)}` : ""}`;
}

/**
 * An optional amount as typed: blank, or a non-negative number with at most `digits` whole digits
 * and two decimal places. Checked as text: binary floating point cannot test decimal places reliably.
 */
export function isOptionalAmount(text: string, digits: number): boolean {
  const match = /^(\d+)(?:\.\d{1,2})?$/.exec(text.trim());
  return text.trim() === "" || (!!match && match[1].length <= digits);
}

/** An amount on an official sheet: whole taka plain, otherwise always two decimals. */
export function sheetAmount(amount: number): string {
  const paisa = Math.round(amount * 100) % 100;
  return amount.toLocaleString("en-US", { minimumFractionDigits: paisa ? 2 : 0, maximumFractionDigits: 2 });
}

/** Bangladesh-friendly amount wording (crore/lakh/thousand), exact to the paisa so that it matches the figure. */
export function amountInWords(amount: number): string {
  const total = Math.max(0, Math.round(amount * 100));
  const paisa = total % 100;
  const taka = takaInWords((total - paisa) / 100);
  return paisa ? `${taka} taka and ${underThousand(paisa)} paisa only` : `${taka} taka only`;
}

function takaInWords(taka: number): string {
  let value = taka;
  if (value === 0) return "Zero";
  const chunks: string[] = [];
  const units: Array<[number, string]> = [[10_000_000, "Crore"], [100_000, "Lakh"], [1_000, "Thousand"]];
  for (const [size, name] of units) {
    const count = Math.floor(value / size);
    if (count) { chunks.push(`${underThousand(count)} ${name}`); value %= size; }
  }
  if (value) chunks.push(underThousand(value));
  return chunks.join(" ");
}
