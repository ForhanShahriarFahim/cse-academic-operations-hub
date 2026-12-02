import { getOptionalActor } from "@/lib/auth";
import { safeCsv } from "@/lib/csv-safe";
import { BALANCE_CSV_HEADERS, balanceCsvRows, balanceRows, leavePageContext } from "@/lib/leave-data";
import { leaveYear } from "@/lib/leave";

export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const refuse = (status: number, message: string) => new Response(message, { status, headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" } });

/** LEAVE-01A balances CSV: the same rows as the Balances page. Day counts only, never reasons (D-6). */
export async function GET(request: Request) {
  if (!await getOptionalActor()) return refuse(401, "Sign in to download leave balances.");
  const ctx = await leavePageContext();
  if (!ctx.tabs.balances) return refuse(403, "You do not have access to leave balances.");
  const asked = new URL(request.url).searchParams.get("year") ?? "";
  const year = /^\d{4}$/.test(asked) ? Number(asked) : leaveYear(ctx.today);
  const rows = balanceCsvRows(await balanceRows(ctx, year));
  return new Response(safeCsv([BALANCE_CSV_HEADERS, ...rows]), { headers: {
    ...headers, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="leave-balances-${year}.csv"`,
  } });
}

export async function HEAD() {
  return new Response(null, { status: 405, headers: { Allow: "GET", ...headers } });
}
