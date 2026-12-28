import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { withCtx, closeDb } from "@/db/client";
import { leads, leadEvents } from "@/db/schema";
import { createLead } from "@/server/leads/service";
import { applyCopilot, copilotFor } from "@/server/copilot";
import { freshOrg, ownerSql } from "../helpers";

let env: Awaited<ReturnType<typeof freshOrg>>;
let leadId: string;
beforeAll(async () => {
  env = await freshOrg();
  const lead = await withCtx(env.sys, (tx) => createLead(tx, env.sys, { firstName: "Noor", lastName: "Ali", eventType: "wedding", phone: "4165550100"} as never));
  leadId = lead.id;
  const sql = ownerSql(); // Goodshuffle status comes from the sync, not the lead form
  await sql`update leads set goodshuffle_status = 'quote_sent' where id = ${leadId}`;
  await sql.end();
});
afterAll(closeDb);

describe("Copilot on a real lead", () => {
  it("offers updates from the record, and applies one through updateLead (logged)", async () => {
    const me = env.as(env.sameer);
    const pack = await withCtx(me, (tx) => copilotFor(tx, me, leadId, new Date()));
    expect(pack!.suggestions.map((s) => s.id)).toContain("mark_quoted");
    const r = await withCtx(me, (tx) => applyCopilot(tx, me, leadId, "mark_quoted", new Date()));
    expect(r.ok).toBe(true);
    const [l] = await withCtx(me, (tx) => tx.select().from(leads).where(eq(leads.id, leadId)));
    expect(l.status).toBe("proposal_sent");
    const events = await withCtx(me, (tx) => tx.select().from(leadEvents).where(eq(leadEvents.leadId, leadId)));
    expect(events.some((e) => e.field === "status" && e.newValue === "proposal_sent")).toBe(true);
  });

  it("a late follow-up is moved, not doubled: the lead stops counting as overdue", async () => {
    const me = env.as(env.sameer);
    const { setFollowUp } = await import("@/server/leads/service");
    const { followUps } = await import("@/db/schema");
    const now = new Date();
    await withCtx(me, (tx) => setFollowUp(tx, me, leadId, { dueAt: new Date(now.getTime() - 3 * 86_400_000), note: "Check in" }, new Date(now.getTime() - 4 * 86_400_000)));
    const pack = await withCtx(me, (tx) => copilotFor(tx, me, leadId, now));
    expect(pack!.risks.map((r) => r.id)).toContain("overdue");
    expect((await withCtx(me, (tx) => applyCopilot(tx, me, leadId, "set_follow_up", now))).ok).toBe(true);
    const open = await withCtx(me, (tx) => tx.select().from(followUps).where(eq(followUps.leadId, leadId)));
    expect(open.filter((f) => !f.doneAt)).toHaveLength(1);
    const [l] = await withCtx(me, (tx) => tx.select().from(leads).where(eq(leads.id, leadId)));
    expect(l.nextFollowUpAt!.getTime()).toBeGreaterThan(now.getTime());
    const after = await withCtx(me, (tx) => copilotFor(tx, me, leadId, now));
    expect(after!.risks.map((r) => r.id)).not.toContain("overdue");
  });

  it("refuses a suggestion that is no longer offered (or was never shown)", async () => {
    const me = env.as(env.sameer);
    expect(await withCtx(me, (tx) => applyCopilot(tx, me, leadId, "mark_quoted", new Date()))).toMatchObject({ ok: false });
    expect(await withCtx(me, (tx) => applyCopilot(tx, me, leadId, "make_it_won", new Date()))).toMatchObject({ ok: false });
  });
});
