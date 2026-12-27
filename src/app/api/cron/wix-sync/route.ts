import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { resolveOrgId } from "@/server/org";
import { runWixSync, wixRestClient } from "@/server/intake/wix-sync";
import { configuredCalendars, inspectCalendars, inspectItems, runGoodshuffleSync, setGsCreateLeads } from "@/server/integrations/goodshuffle";
import { runOpsSync } from "@/server/ops/sync";
import { applyBookings, undoBookingWins, runSetmoreSync, setmoreConfigured, setmoreRestClient, dbTokenStore } from "@/server/integrations/setmore";
import { systemCtx, withCtx } from "@/db/client";
import { and, eq } from "drizzle-orm";
import { integrationState } from "@/db/schema";
import { dateInTz, addDaysToDate } from "@/lib/dates";
import { generateFloralLines } from "@/server/floral";
import { runNightly } from "@/server/jobs";
import { buildWeeklySummary, sendWeeklySummary, weeklySummaryTiming } from "@/server/reports/weekly-summary-job";
import { emailRemindersConfigured, smtpTransport } from "@/server/email-reminders";
import { applyPastReplies, imapClient, mailboxConfigured, runMailboxSync } from "@/server/integrations/mailbox";
import { inspectWaveSchema, runWaveSync, waveConfigured, waveGraphqlClient } from "@/server/integrations/wave";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Scheduled sync (Wix, Goodshuffle, Ops, Setmore). Called every 15 min by Supabase pg_cron
 * (job "luxel-sync", see docs/scheduling.md); GitHub Actions and Vercel Cron are backups. All send
 * `Authorization: Bearer $CRON_SECRET` (Vercel Cron does this automatically).
 */
async function handle(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization") ?? "";
  const ok = !!secret && secret.length >= 16 && auth.length === secret.length + 7 && timingSafeEqual(Buffer.from(auth), Buffer.from(`Bearer ${secret}`));
  if (!ok) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const orgId = await resolveOrgId();
  if (!orgId) return NextResponse.json({ error: "org not found" }, { status: 500 });

  // ?inspect=goodshuffle: masked shape of the Goodshuffle calendars (no client details)
  if (req.nextUrl.searchParams.get("inspect") === "goodshuffle-items") {
    try {
      return NextResponse.json({ ok: true, items: await inspectItems() });
    } catch (e) {
      return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 502 });
    }
  }
  if (req.nextUrl.searchParams.get("inspect") === "goodshuffle") {
    try {
      return NextResponse.json({ ok: true, calendars: await inspectCalendars() });
    } catch (e) {
      return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 502 });
    }
  }

  // ?inspect=wave: what Wave's API offers (schema names only, no data)
  if (req.nextUrl.searchParams.get("inspect") === "wave" && waveConfigured()) {
    return NextResponse.json({ ok: true, wave: await inspectWaveSchema(process.env.WAVE_ACCESS_TOKEN!.trim()) });
  }
  // ?preview=weekly-summary: the Monday summary text, without sending anything
  if (req.nextUrl.searchParams.get("preview") === "weekly-summary") {
    const week = req.nextUrl.searchParams.get("week") ?? weeklySummaryTiming().weekStart;
    const { subject, text } = await buildWeeklySummary(orgId, week);
    return NextResponse.json({ ok: true, subject, text });
  }
  // ?mailbox=apply-replies: one-off, leads still New that already emailed us become Contacted
  if (req.nextUrl.searchParams.get("mailbox") === "apply-replies") {
    return NextResponse.json({ ok: true, pastReplies: await applyPastReplies(orgId) });
  }
  // ?setmore=undo-wins: one-off correction of leads the booking sync created as Won
  if (req.nextUrl.searchParams.get("setmore") === "undo-wins") {
    return NextResponse.json({ ok: true, undoWins: await undoBookingWins(systemCtx(orgId)) });
  }

  const started = Date.now();
  // ?only=ops: just the Fulfillment & Ops sync (e.g. to finish a large first run)
  const only = req.nextUrl.searchParams.get("only");
  const out: Record<string, unknown> = { ok: true };
  let failed = false;
  const apiKey = process.env.WIX_API_KEY;
  const siteId = process.env.WIX_SITE_ID;
  // ?only=ops / ?only=mailbox: just that step (e.g. to finish a large first run)
  const step = (k: string) => !only || only === k;
  if (!step("wix")) {
    // skipped
  } else if (apiKey && siteId) {
    try {
      out.wix = await runWixSync(orgId, wixRestClient(apiKey, siteId));
    } catch (e) {
      console.error("[cron] wix sync failed", e);
      out.wix = { error: (e as Error).message };
      failed = true;
    }
  } else out.wix = { skipped: "WIX_API_KEY / WIX_SITE_ID not configured" };

  if (step("goodshuffle") && Object.keys(configuredCalendars()).length) {
    try {
      // ?goodshuffle=apply-exact: one-off apply of phone/email matches only
      const gsParam = req.nextUrl.searchParams.get("goodshuffle");
      // ?goodshuffle=create-leads: switch on lead creation for unmatched projects, then run
      if (gsParam === "create-leads") await setGsCreateLeads(orgId, true);
      const g = gsParam === "apply-exact"
        ? await runGoodshuffleSync(orgId, { mode: "apply", onlyExact: true })
        : await runGoodshuffleSync(orgId);
      out.goodshuffle = { mode: g.mode, events: g.events, changes: g.changes?.length ?? 0, applied: g.changes?.filter((c) => c.applied).length ?? 0, unmatched: g.unmatched?.length ?? 0, created: g.created ?? 0, tagged: g.tagged ?? 0 };
    } catch (e) {
      console.error("[cron] goodshuffle sync failed", e);
      out.goodshuffle = { error: (e as Error).message };
      failed = true;
    }
  }
  // Fulfillment & Ops: signed Goodshuffle contracts → event board (pull sheets, setup, teardown)
  if (step("ops") && (configuredCalendars().signed || configuredCalendars().action_needed)) {
    try {
      // part of the 60s limit, leaving room for the steps after it (each event commits on its own; the next run continues)
      out.ops = await runOpsSync(orgId, { budgetMs: Math.max(5_000, (only === "ops" ? 48_000 : 32_000) - (Date.now() - started)) });
      // florist sheets follow the Goodshuffle lines just synced (drafts only; the team's edits are never changed)
      try {
        const today = dateInTz(new Date());
        const ctx = systemCtx(orgId);
        out.floral = await withCtx(ctx, (tx) => generateFloralLines(tx, ctx, today, addDaysToDate(today, 730)));
      } catch (e) {
        console.error("[cron] floral generation failed", e);
        out.floral = { error: (e as Error).message };
      }
    } catch (e) {
      console.error("[cron] ops sync failed", e);
      out.ops = { error: (e as Error).message };
      failed = true;
    }
  }
  if (step("setmore") && setmoreConfigured()) {
    try {
      const sm = await runSetmoreSync(orgId, setmoreRestClient(process.env.SETMORE_REFRESH_TOKEN!.trim(), fetch, dbTokenStore(orgId)));
      // bookings → leads: link or create, move statuses forward, replace stale follow-ups (see applyBookings)
      const b = await applyBookings(systemCtx(orgId));
      out.setmore = { ...sm, linkedByName: b.linkedByName, created: b.created, statusesApplied: b.statusesApplied, followUpsMoved: b.followUpsMoved, errors: b.errors.length, firstErrors: b.errors.slice(0, 3) };
    } catch (e) {
      console.error("[cron] setmore sync failed", e);
      out.setmore = { error: (e as Error).message };
      failed = true;
    }
  }
  // Wave (accounting): invoices, read-only, matched to Goodshuffle contracts
  if (step("wave") && waveConfigured()) {
    try {
      const w = await runWaveSync(orgId, waveGraphqlClient(process.env.WAVE_ACCESS_TOKEN!.trim()));
      out.wave = { business: w.businessName, accounts: w.accounts, invoices: w.invoices, matched: w.matched };
    } catch (e) {
      console.error("[cron] wave sync failed", e);
      out.wave = { error: (e as Error).message };
      failed = true;
    }
  }
  // info@ mailbox → emails logged on lead timelines (whatever time is left; it resumes next run)
  if (step("mailbox") && mailboxConfigured()) {
    try {
      const m = await runMailboxSync(orgId, await imapClient(), { budgetMs: Math.max(5_000, 50_000 - (Date.now() - started)) });
      out.mailbox = { read: m.read, logged: m.logged, leadsReached: m.leadsReached, followUpsClosed: m.followUpsClosed };
    } catch (e) {
      console.error("[cron] mailbox sync failed", e);
      out.mailbox = { error: (e as Error).message };
      failed = true;
    }
  }
  // Monday from 8:00 Toronto: weekly sales summary to the two owners (once per week; ?only=weekly-summary&force=1 resends)
  if ((step("weekly-summary") || only === "weekly-summary") && emailRemindersConfigured()) {
    try {
      const r = await sendWeeklySummary(orgId, await smtpTransport(), { force: only === "weekly-summary" && req.nextUrl.searchParams.get("force") === "1" });
      if (r.sent) out.weeklySummary = r;
    } catch (e) {
      console.error("[cron] weekly summary failed", e);
      out.weeklySummary = { error: (e as Error).message };
    }
  }
  // once a day: duplicate scan across all leads (flags same email/phone, same name + date + venue, …)
  // ?only=dedupe forces it now; otherwise only when this run has time to spare
  if ((only === "dedupe" || (!only && Date.now() - started < 30_000)) && step("dedupe")) {
    const today = dateInTz(new Date());
    const ctx = systemCtx(orgId);
    const [row] = await withCtx(ctx, (tx) => tx.select().from(integrationState).where(and(eq(integrationState.orgId, orgId), eq(integrationState.key, "dedupe_scan"))));
    if (only === "dedupe" || (row?.value as { day?: string } | undefined)?.day !== today) {
      try {
        const r = await runNightly(orgId);
        const value = { day: today, ...r };
        await withCtx(ctx, (tx) =>
          tx.insert(integrationState).values({ orgId, key: "dedupe_scan", value, updatedAt: new Date() }).onConflictDoUpdate({ target: [integrationState.orgId, integrationState.key], set: { value, updatedAt: new Date() } }),
        );
        out.dedupe = r;
      } catch (e) {
        console.error("[cron] duplicate scan failed", e);
        out.dedupe = { error: (e as Error).message };
      }
    }
  }
  // keep the old top-level shape for the Wix result (status panel / GitHub log)
  if (out.wix && typeof out.wix === "object" && !("error" in (out.wix as object))) Object.assign(out, out.wix);
  return NextResponse.json({ ...out, ok: !failed }, { status: failed ? 502 : 200 });
}

export const GET = handle;
export const POST = handle;
