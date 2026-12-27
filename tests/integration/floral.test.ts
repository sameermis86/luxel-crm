import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { withCtx, closeDb } from "@/db/client";
import { floralLines, floralRecipes } from "@/db/schema";
import { floralWeek, generateFloralLines } from "@/server/floral";
import { freshOrg, addUser, ownerSql } from "../helpers";

let env: Awaited<ReturnType<typeof freshOrg>>;
let eventId = "";

beforeAll(async () => {
  env = await freshOrg();
  const sql = ownerSql();
  const [e] = await sql`insert into ops_events (org_id, project, gs_status, name, event_date) values (${env.orgId}, '231000001', 'signed', 'Test wedding', '2027-03-27') returning id`;
  eventId = e.id;
  const item = (area: string, name: string, qty: number) => sql`insert into ops_items (org_id, event_id, area, name, qty, from_gs) values (${env.orgId}, ${eventId}, ${area}, ${name}, ${qty}, true)`;
  await item("Guest tables", "Low Fresh Floral Arrangement - Effortless", 12);
  await item("Head table", "4 ft Long and Low Fresh Floral Arrangement (Ivory and Greenery)", 1);
  await item("Personal", "Effortless Bridal Bouquet", 1);
  await item("Guest tables", "Low Silk Floral Arrangement- Elegant", 10);
  await sql.end();
});
afterAll(closeDb);

describe("floral module (database)", () => {
  it("loads the starter library and drafts florist lines from Goodshuffle fresh items", async () => {
    const r = await withCtx(env.sys, (tx) => generateFloralLines(tx, env.sys, "2027-01-01", "2027-12-31"));
    expect(r).toMatchObject({ events: 1, created: 3, unmatched: 0 });
    const w = await withCtx(env.as(env.sameer), (tx) => floralWeek(tx, "2027-03-22"));
    expect(w.events).toHaveLength(1);
    expect(w.totals["White hydrangea"]).toBe(12 * 7 + 4 * 4);
    expect(w.totals["Playa Blanca rose"]).toBe(12 * 7 + 4 * 4 + 12);
    const hyd = w.sheet.find((s) => s.flower === "White hydrangea")!;
    expect(hyd).toMatchObject({ needed: 100, pack: 35, suggested: 105, supplier: "Apex Flowers" });
  });

  it("re-running keeps the team's edits", async () => {
    await withCtx(env.as(env.sameer), (tx) => tx.update(floralLines).set({ quantity: 20, edited: true }).where(eq(floralLines.name, "Low Fresh Floral Arrangement - Effortless")));
    const sql = ownerSql();
    await sql`update ops_items set qty = 14 where name = 'Low Fresh Floral Arrangement - Effortless'`;
    await sql.end();
    const r = await withCtx(env.sys, (tx) => generateFloralLines(tx, env.sys, "2027-01-01", "2027-12-31"));
    expect(r).toMatchObject({ created: 0, updated: 0 });
    const [l] = await withCtx(env.sys, (tx) => tx.select().from(floralLines).where(eq(floralLines.name, "Low Fresh Floral Arrangement - Effortless")));
    expect(l.quantity).toBe(20);
  });

  it("access: no Floral access means nothing visible; only managers change recipes", async () => {
    const u = await addUser(env.orgId, "Sales Person", "staff");
    const staff = env.as({ id: u.id, role: "staff" });
    expect(await withCtx(staff, (tx) => tx.select().from(floralLines))).toHaveLength(0);
    const sql = ownerSql();
    await sql`insert into user_access (org_id, user_id, module, level) values (${env.orgId}, ${u.id}, 'floral', 'edit') on conflict (user_id, module) do update set level = 'edit'`;
    await sql.end();
    expect((await withCtx(staff, (tx) => tx.select().from(floralLines))).length).toBe(3);
    const changed = await withCtx(staff, (tx) => tx.update(floralRecipes).set({ description: "x" }).returning({ id: floralRecipes.id }));
    expect(changed).toHaveLength(0); // edit can't change the library
  });
});
