import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { withCtx, closeDb } from "@/db/client";
import { leadEvents, stageChecks } from "@/db/schema";
import { createLead, updateLead } from "@/server/leads/service";
import { checklistGate, setCheck } from "@/server/checklist";
import { freshOrg, addUser, rejectsWith } from "../helpers";

let env: Awaited<ReturnType<typeof freshOrg>>;
let leadId: string;
beforeAll(async () => {
  env = await freshOrg();
  const lead = await withCtx(env.sys, (tx) => createLead(tx, env.sys, { firstName: "Ava", lastName: "Lee", eventType: "wedding", status: "contacted" } as never));
  leadId = lead.id;
});
afterAll(closeDb);

describe("stage exit checklist (database)", () => {
  it("ticks only Settings items for the current stage, and logs each tick", async () => {
    const me = env.as(env.sameer);
    const c = await withCtx(me, (tx) => setCheck(tx, me, leadId, "Budget range discussed", true));
    expect(c.open).toEqual(["Consultation offered"]);
    await rejectsWith(withCtx(me, (tx) => setCheck(tx, me, leadId, "Made up item", true)), /isn't on this stage's checklist/);
    const ev = await withCtx(me, (tx) => tx.select().from(leadEvents).where(eq(leadEvents.leadId, leadId)));
    expect(ev.some((e) => e.type === "checklist_ticked" && (e.payload as { item?: string }).item === "Budget range discussed")).toBe(true);
  });

  it("a forward move reports the open items; backward and closing moves don't", async () => {
    const me = env.as(env.sameer);
    expect(await withCtx(me, (tx) => checklistGate(tx, me, leadId, "consult_scheduled"))).toEqual(["Consultation offered"]);
    expect(await withCtx(me, (tx) => checklistGate(tx, me, leadId, "lost"))).toEqual([]);
    expect(await withCtx(me, (tx) => checklistGate(tx, me, leadId, "new"))).toEqual([]);
    await withCtx(me, (tx) => setCheck(tx, me, leadId, "Consultation offered", true));
    expect(await withCtx(me, (tx) => checklistGate(tx, me, leadId, "consult_scheduled"))).toEqual([]);
  });

  it("after the lead moves on, the next stage starts fresh", async () => {
    const me = env.as(env.sameer);
    await withCtx(me, (tx) => updateLead(tx, me, leadId, { status: "consult_scheduled" } as never));
    expect(await withCtx(me, (tx) => checklistGate(tx, me, leadId, "consult_held"))).toEqual(["Consultation booked", "Inspiration photos requested"]);
  });

  it("RLS: someone without Sales access sees no ticks", async () => {
    const u = await addUser(env.orgId, "Florist", "staff");
    const florist = env.as({ id: u.id, role: "staff" });
    const { ownerSql } = await import("../helpers");
    const sql = ownerSql();
    await sql`insert into user_access (org_id, user_id, module, level) values (${env.orgId}, ${u.id}, 'sales', 'none') on conflict (user_id, module) do update set level = 'none'`;
    await sql.end();
    expect(await withCtx(florist, (tx) => tx.select().from(stageChecks))).toHaveLength(0);
  });
});
