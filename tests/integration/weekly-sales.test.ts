import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withCtx, closeDb } from "@/db/client";
import { createLead, updateLead, setFollowUp, logActivity } from "@/server/leads/service";
import { weeklySales } from "@/server/reports/weekly-sales";
import { freshOrg } from "../helpers";

let env: Awaited<ReturnType<typeof freshOrg>>;
const at = (iso: string) => new Date(iso);

beforeAll(async () => {
  env = await freshOrg();
  const mk = (first: string, createdAt: Date, channel: "quote_builder" | "contact_us_form") =>
    withCtx(env.sys, (tx) => createLead(tx, env.sys, { firstName: first, lastName: "T", eventType: "wedding", captureChannel: channel } as never, { createdAt, now: createdAt }));
  const a = await mk("A", at("2026-12-01T15:00:00Z"), "quote_builder");
  await mk("B", at("2026-12-02T15:00:00Z"), "contact_us_form");
  await mk("C", at("2026-11-25T15:00:00Z"), "quote_builder"); // previous week
  await withCtx(env.sys, async (tx) => {
    await logActivity(tx, env.sys, a.id, { kind: "call", direction: "outbound", summary: "intro", occurredAt: at("2026-12-01T17:00:00Z") }, at("2026-12-01T17:00:00Z"));
    await updateLead(tx, env.sys, a.id, { goodshuffleStatus: "signed" }, { now: at("2026-12-03T15:00:00Z") });
    await setFollowUp(tx, env.sys, a.id, { dueAt: at("2026-12-04T15:00:00Z") }, at("2026-12-03T15:00:00Z"));
  });
});
afterAll(closeDb);

describe("weekly sales report", () => {
  it("counts the week (Toronto), compares with the previous week, and holds no names", async () => {
    const r = await withCtx(env.sys, (tx) => weeklySales(tx, "2026-11-30", at("2026-12-09T15:00:00Z")));
    expect(r.week).toMatchObject({ start: "2026-11-30", end: "2026-12-06" });
    expect(r.newLeads).toMatchObject({ total: 2, previousWeek: 1 });
    expect(r.firstContact.contacted).toBe(1);
    expect(r.statusChanges.thisWeek.contacted).toBe(1);
    expect(r.goodshuffle.stageChanges.signed).toBe(1);
    expect(r.activity).toContainEqual({ kind: "call", direction: "outbound", n: 1 });
    expect(r.now.overdueFollowUps).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(r)).not.toMatch(/"(A|B|C)"|firstName|email|phone/);
  });
});

import { renderWeeklySummary } from "@/lib/weekly-summary";
import { sendWeeklySummary, weeklySummaryTiming } from "@/server/reports/weekly-summary-job";
import type { OutgoingMail } from "@/server/email-reminders";

describe("weekly sales summary email", () => {
  it("is due Monday from 8:00 Toronto, for the previous Monday–Sunday", () => {
    expect(weeklySummaryTiming(new Date("2026-12-14T12:30:00Z"))).toEqual({ weekStart: "2026-12-07", due: false }); // Monday 7:30 Toronto
    expect(weeklySummaryTiming(new Date("2026-12-14T13:05:00Z"))).toEqual({ weekStart: "2026-12-07", due: true }); // Monday 8:05
    expect(weeklySummaryTiming(new Date("2026-12-16T15:00:00Z"))).toMatchObject({ weekStart: "2026-12-07", due: false }); // Wednesday
  });
  it("renders the agreed sections from counts only", async () => {
    const r = await withCtx(env.sys, (tx) => weeklySales(tx, "2026-11-30", at("2026-12-09T15:00:00Z")));
    const { subject, text } = renderWeeklySummary(r);
    expect(subject).toBe("Luxel weekly sales: Nov 30 – Dec 6 · 2 new leads, 1 signed");
    for (const h of ["HEADLINE:", "NEW LEADS: 2 (Contact form 1, Quote Builder 1)", "PIPELINE MOVES", "CONTRACTS", "TEAM ACTIVITY:", "WHERE WE STAND:", "NEXT WEEK"]) expect(text).toContain(h);
    expect(text).toContain("1 calls");
  });
  it("emails the active owners once per week, and records it", async () => {
    process.env.MAILBOX_IMAP_USER = "info@luxeldecor.com";
    const sent: OutgoingMail[] = [];
    const t = { async send(m: OutgoingMail) { sent.push(m); return { messageId: "<x>", raw: Buffer.from("") }; } };
    const monday = new Date("2026-12-07T14:00:00Z"); // 9:00 Toronto
    const r = await sendWeeklySummary(env.orgId, t, { now: monday });
    expect(r).toMatchObject({ sent: true, weekStart: "2026-11-30", recipients: 2 });
    expect(sent.map((m) => m.to).sort()).toEqual([env.mansi.email, env.sameer.email].sort());
    expect((await sendWeeklySummary(env.orgId, t, { now: new Date("2026-12-07T15:00:00Z") })).sent).toBe(false); // once per week
    expect((await sendWeeklySummary(env.orgId, t, { now: new Date("2026-12-08T14:00:00Z") })).sent).toBe(false); // not Monday
    const { auditLog } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    expect((await withCtx(env.sys, (tx) => tx.select().from(auditLog).where(eq(auditLog.action, "report.weekly_sales_sent")))).length).toBe(1);
  });
});
