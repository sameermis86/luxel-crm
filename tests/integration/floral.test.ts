import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { withCtx, closeDb } from "@/db/client";
import { floralLines, floralRecipes } from "@/db/schema";
import { floralWeek } from "@/server/floral";
import { freshOrg, addUser, ownerSql } from "../helpers";

let env: Awaited<ReturnType<typeof freshOrg>>;
const TOKEN = "z".repeat(40);
const invoice = (pieces: { key: string; qty: number; piece: string; text?: string; instructions?: string }[], notes = "All Flowers are Faux and rentals except personal flowers. Ivory, touch of plum and greenery.") => ({
  invoices: [{ project: "231000001", invoiceDate: "2026-09-16", eventDate: "2027-03-27", file: "Test March 27 2027-231000001.pdf", notes, pieces: pieces.map((p) => ({ section: "Personal Flowers Fresh", instructions: null, text: p.piece, ...p })) }, { project: "999999999", file: "unknown.pdf", pieces: [] }],
});
async function post(body: unknown, token: string | null = TOKEN) {
  const { POST } = await import("@/app/api/floral/invoices/route");
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers["x-luxel-sync-token"] = token;
  return POST(new NextRequest("http://localhost/api/floral/invoices", { method: "POST", body: JSON.stringify(body), headers }));
}

beforeAll(async () => {
  env = await freshOrg();
  process.env.ORDERS_SYNC_TOKEN = TOKEN;
  const sql = ownerSql();
  const [e] = await sql`insert into ops_events (org_id, project, gs_status, name, event_date) values (${env.orgId}, '231000001', 'signed', 'Test wedding', '2027-03-27') returning id`;
  // an old draft made from a Goodshuffle item before the switch: replaced once the invoice arrives
  await sql`insert into floral_lines (org_id, event_id, name, quantity, source) values (${env.orgId}, ${e.id}, 'Old Goodshuffle draft', 5, 'auto')`;
  await sql.end();
});
afterAll(closeDb);

describe("floral sheets from the invoices folder (database)", () => {
  it("refuses a wrong key", async () => {
    expect((await post(invoice([]), "x".repeat(40))).status).toBe(401);
  });

  it("matches the invoice to its event, makes lines from fresh pieces, keeps the notes, replaces old drafts", async () => {
    const res = await post(invoice([{ key: "5-1", qty: 1, piece: "Bride Bouquet", instructions: "White and plum calla lily, round, ivory ribbon" }, { key: "5-2", qty: 4, piece: "Bridesmaid Bouquets" }, { key: "5-3", qty: 8, piece: "Boutonnieres All Burgundy Calla Lily" }]));
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, matched: 1, unmatched: ["999999999"], created: 3, replacedDrafts: 1 });
    const w = await withCtx(env.as(env.sameer), (tx) => floralWeek(tx, "2027-03-22"));
    expect(w.events[0].lines.map((l) => [l.name, l.quantity, l.source])).toEqual([["Bride Bouquet", 1, "invoice"], ["Bridesmaid Bouquets", 4, "invoice"], ["Boutonnieres All Burgundy Calla Lily", 8, "invoice"]]);
    expect(w.events[0].invoice?.notes).toContain("except personal flowers");
    expect(w.totals["Playa Blanca rose"]).toBe(4 * 8); // bridesmaids: the recipe (no flowers named)
    expect(w.totals["Plum calla lily"]).toBeGreaterThan(0); // bride: the invoice names white and plum callas
    expect(w.totals["Burgundy calla lily"]).toBe(8); // 8 boutonnieres "All Burgundy Calla Lily"
  });

  it("re-sync: quantities follow the invoice, team edits stay, untouched dropped pieces go", async () => {
    await withCtx(env.as(env.sameer), (tx) => tx.update(floralLines).set({ quantity: 6, edited: true }).where(eq(floralLines.name, "Bridesmaid Bouquets")));
    const body = await (await post(invoice([{ key: "5-1", qty: 1, piece: "Bride Bouquet" }, { key: "5-2", qty: 5, piece: "Bridesmaid Bouquets" }]))).json();
    expect(body).toMatchObject({ created: 0, flagged: 0, replacedDrafts: 1 });
    const rows = await withCtx(env.sys, (tx) => tx.select().from(floralLines));
    const by = (n: string) => rows.find((r) => r.name === n)!;
    expect(by("Bridesmaid Bouquets").quantity).toBe(6); // the team's number, not the invoice's 5
    expect(rows.find((r) => r.name === "Boutonnieres All Burgundy Calla Lily")).toBeUndefined();
  });

  it("access: no Floral access means nothing visible; edit can't change the recipe library", async () => {
    const u = await addUser(env.orgId, "Sales Person", "staff");
    const staff = env.as({ id: u.id, role: "staff" });
    expect(await withCtx(staff, (tx) => tx.select().from(floralLines))).toHaveLength(0);
    const sql = ownerSql();
    await sql`insert into user_access (org_id, user_id, module, level) values (${env.orgId}, ${u.id}, 'floral', 'edit') on conflict (user_id, module) do update set level = 'edit'`;
    await sql.end();
    expect((await withCtx(staff, (tx) => tx.select().from(floralLines))).length).toBe(2);
    expect(await withCtx(staff, (tx) => tx.update(floralRecipes).set({ description: "x" }).returning({ id: floralRecipes.id }))).toHaveLength(0);
  });
});
