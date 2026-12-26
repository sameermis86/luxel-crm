import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withCtx, closeDb } from "@/db/client";
import { funnelEvents } from "@/db/schema";
import { recordFunnelEvent, toolFunnel } from "@/server/funnel";
import { freshOrg, addUser } from "../helpers";

let env: Awaited<ReturnType<typeof freshOrg>>;
const NOW = new Date("2026-12-26T15:00:00Z");
const ev = (session: string, event: any, step?: any) => ({ tool: "estimator" as const, session, event, step, context: "weddings" as const });

beforeAll(async () => {
  env = await freshOrg();
  for (const s of ["visitAAAA1", "visitBBBB2", "visitCCCC3"]) {
    await recordFunnelEvent(env.orgId, ev(s, "tool_viewed"), NOW);
    await recordFunnelEvent(env.orgId, ev(s, "tool_started"), NOW);
    await recordFunnelEvent(env.orgId, ev(s, "step_viewed", "details"), NOW);
  }
  await recordFunnelEvent(env.orgId, ev("visitAAAA1", "step_viewed", "contact"), NOW);
  await recordFunnelEvent(env.orgId, ev("visitAAAA1", "lead_captured", "contact"), NOW);
});
afterAll(closeDb);

describe("funnel events (database)", () => {
  it("ignores a repeat of the same visit, event and step", async () => {
    expect(await recordFunnelEvent(env.orgId, ev("visitAAAA1", "step_viewed", "details"), NOW)).toBe(false);
    const rows = await withCtx(env.sys, (tx) => tx.select().from(funnelEvents));
    expect(rows.length).toBe(11);
  });

  it("counts distinct visits per step for the funnel", async () => {
    const f = await withCtx(env.as(env.sameer), (tx) => toolFunnel(tx, "estimator", new Date(NOW.getTime() - 86_400_000), new Date(NOW.getTime() + 1)));
    const by = Object.fromEntries(f.rows.map((r) => [r.key, r.visits]));
    expect(by).toMatchObject({ viewed: 3, started: 3, details: 3, contact: 1, contact_given: 1, review: 0 });
    expect(f.since).not.toBeNull();
  });

  it("access rules: people without Sales can't read it, and nobody signed in can write it", async () => {
    const u = await addUser(env.orgId, "Ops Only", "staff");
    const { ownerSql } = await import("../helpers");
    const sql = ownerSql();
    await sql`insert into user_access (org_id, user_id, module, level) values (${env.orgId}, ${u.id}, 'sales', 'none') on conflict (user_id, module) do update set level = 'none'`;
    await sql.end();
    const staff = env.as({ id: u.id, role: "staff" });
    expect((await withCtx(staff, (tx) => tx.select().from(funnelEvents))).length).toBe(0);
    await expect(withCtx(env.as(env.sameer), (tx) => tx.insert(funnelEvents).values({ orgId: env.orgId, tool: "estimator", session: "ownerXXXX", event: "tool_viewed" }))).rejects.toThrow();
  });
});
