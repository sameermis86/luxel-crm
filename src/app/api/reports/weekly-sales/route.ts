import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { withCtx, systemCtx } from "@/db/client";
import { resolveOrgId } from "@/server/org";
import { weeklySales } from "@/server/reports/weekly-sales";
import { addDaysToDate, dateInTz } from "@/lib/dates";

export const dynamic = "force-dynamic";

/**
 * GET /api/reports/weekly-sales?week=YYYY-MM-DD (a Monday; default: last full week), Bearer CRON_SECRET.
 * Counts and totals only, read-only. For the weekly sales summary skill.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization") ?? "";
  const ok = !!secret && secret.length >= 16 && auth.length === secret.length + 7 && timingSafeEqual(Buffer.from(auth), Buffer.from(`Bearer ${secret}`));
  if (!ok) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const today = dateInTz(new Date());
  const dow = (new Date(today + "T12:00:00Z").getUTCDay() + 6) % 7; // Monday = 0
  const lastMonday = addDaysToDate(today, -dow - 7);
  const parsed = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).safeParse(req.nextUrl.searchParams.get("week") ?? lastMonday);
  if (!parsed.success) return NextResponse.json({ error: "week must be YYYY-MM-DD" }, { status: 400 });
  const orgId = await resolveOrgId();
  if (!orgId) return NextResponse.json({ error: "org not found" }, { status: 500 });
  const report = await withCtx(systemCtx(orgId), (tx) => weeklySales(tx, parsed.data));
  return NextResponse.json({ ok: true, report });
}
