import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { resolveOrgId } from "@/server/org";
import { systemCtx, withCtx } from "@/db/client";
import { orderBookSyncSchema } from "@/lib/order-book";
import { replaceOrderBook } from "@/server/order-book";
import { waveChecks } from "@/server/wave-checks";
import { dateInTz } from "@/lib/dates";
import { archiveCalendarEntryLeads, archiveIncompleteSetmoreLeads, archiveSetmoreHistoryLeads, setmoreLeadBreakdown } from "@/server/integrations/setmore";
import { audit } from "@/server/audit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_BYTES = 2_000_000;

/**
 * Receives the master order list (raw rows of the newest OneDrive "Luxel Orders" workbook) from the scheduled sync session.
 * Auth: header `x-luxel-sync-token` must equal ORDERS_SYNC_TOKEN (32+ chars). Replaces the mirror in one transaction.
 */
export async function POST(req: NextRequest) {
  const secret = process.env.ORDERS_SYNC_TOKEN ?? "";
  const got = req.headers.get("x-luxel-sync-token") ?? "";
  const ok = secret.length >= 32 && got.length === secret.length && timingSafeEqual(Buffer.from(got), Buffer.from(secret));
  if (!ok) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const raw = await req.text();
  if (raw.length > MAX_BYTES) return NextResponse.json({ error: "too large" }, { status: 413 });
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }
  const parsed = orderBookSyncSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "invalid", issues: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`) }, { status: 400 });

  const orgId = await resolveOrgId();
  if (!orgId) return NextResponse.json({ error: "org not found" }, { status: 500 });
  const ctx = systemCtx(orgId);
  const r = await withCtx(ctx, (tx) => replaceOrderBook(tx, ctx, parsed.data));
  // data hygiene with the daily sync too (it also runs with every Setmore sync): Setmore entries without a name,
  // email and phone are archived; counts only in the reply
  const sm = await archiveIncompleteSetmoreLeads(ctx);
  // one-time, owner-approved (2026-12-29): ?setmore=calendar-dry counts, ?setmore=calendar archives leads made from
  // calendar entries that weren't Goodshuffle projects
  const mode = req.nextUrl.searchParams.get("setmore");
  const history = mode === "history" ? await archiveSetmoreHistoryLeads(ctx) : null;
  if (history) await withCtx(ctx, (tx) => audit(tx, ctx, "leads.setmore_history_cleanup", null, { archived: history.archived }));
  const breakdown = mode === "calendar-dry" || mode === "history" ? await setmoreLeadBreakdown(ctx) : null;
  const calendar = mode === "calendar" || mode === "calendar-dry" ? await archiveCalendarEntryLeads(ctx, new Date(), { dryRun: mode === "calendar-dry" }) : null;
  if (calendar && mode === "calendar") await withCtx(ctx, (tx) => audit(tx, ctx, "leads.calendar_entry_cleanup", null, calendar));
  // Wave tax & prepayment checks, counts only (Finance → Tax & prepayments has the detail)
  const wc = await withCtx(ctx, (tx) => waveChecks(tx, dateInTz(new Date())));
  const waveCheck = { invoices: wc.invoices, linesRead: wc.tax.checked, missingTax: wc.tax.flagged.length, futureEvents: wc.prepay.future, prepaidAsSales: wc.prepay.flagged.length, prepaidAsSalesAmount: Math.round(wc.prepay.flagged.reduce((t, f) => t + f.salesAmount, 0)), noEventDate: wc.prepay.noEventDate, eventYears: wc.eventYears, ledger: { lines: wc.ledger.lines, covers: wc.ledger.covers, salesChecked: wc.ledger.tax.checked, salesWithoutTax: wc.ledger.tax.flagged.length, futureBookings: wc.ledger.prepay.futureBookings, depositsAsSales: wc.ledger.prepay.flagged.length, depositsAsSalesAmount: Math.round(wc.ledger.prepay.flagged.reduce((t, f) => t + f.amount, 0)) } };
  return NextResponse.json({ ok: true, ...r, waveCheck, setmoreCleanup: { archived: sm.archived, keptWorkedOn: sm.kept.length, ...(calendar ? { calendarEntries: calendar } : {}), ...(breakdown ? { setmoreLeads: breakdown } : {}), ...(history ? { historyArchived: history.archived } : {}) } });
}
