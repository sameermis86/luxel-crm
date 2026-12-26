import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { NextRequest } from "next/server";
import { withCtx, closeDb } from "@/db/client";
import { orderBook, orderBookSyncs } from "@/db/schema";
import { orderBookData } from "@/server/order-book";
import { freshOrg, addUser, ownerSql } from "../helpers";

let env: Awaited<ReturnType<typeof freshOrg>>;
const TOKEN = "t".repeat(40);
const row = (n: number, eventDate: string, total: number, bookedOn = "2026-12-01") => ({ row: n, invoiceType: "Invoice", invoiceNumber: String(n), bookedOn, venue: "V", eventDate, client: "C", total, net: total * 0.885, balance: total / 2, status: null });

async function post(body: unknown, token: string | null = TOKEN) {
  const { POST } = await import("@/app/api/finance/order-book/route");
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers["x-luxel-sync-token"] = token;
  return POST(new NextRequest("http://localhost/api/finance/order-book", { method: "POST", body: JSON.stringify(body), headers }));
}

beforeAll(async () => {
  env = await freshOrg();
  process.env.ORDERS_SYNC_TOKEN = TOKEN;
});
afterAll(closeDb);

describe("order book sync (database)", () => {
  it("refuses a missing or wrong token, and bad payloads", async () => {
    expect((await post({ sourceFile: "f", rows: [row(2, "2027-01-01", 100)] }, null)).status).toBe(401);
    expect((await post({ sourceFile: "f", rows: [row(2, "2027-01-01", 100)] }, "x".repeat(40))).status).toBe(401);
    expect((await post({ sourceFile: "f", rows: [] })).status).toBe(400);
  });

  it("replaces the whole set on each sync and records the run", async () => {
    let res = await post({ sourceFile: "v1.xlsx", rows: [row(2, "2027-01-01", 100), row(3, "2027-02-01", 200)] });
    expect(res.status).toBe(200);
    res = await post({ sourceFile: "v2.xlsx", skipped: 1, rows: [row(2, "2027-01-01", 150), row(3, "2028-03-01", 300, "2026-12-24")] });
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, rows: 2, latestBookedOn: "2026-12-24" });
    const d = await withCtx(env.as(env.sameer), (tx) => orderBookData(tx));
    expect(d.rows.map((r) => r.total).sort()).toEqual([150, 300]);
    expect(d.last).toMatchObject({ sourceFile: "v2.xlsx", rows: 2, skipped: 1 });
  });

  it("access rules: no Finance access means no rows; nobody signed in can write", async () => {
    const u = await addUser(env.orgId, "Sales Only", "staff");
    const sql = ownerSql();
    await sql`insert into user_access (org_id, user_id, module, level) values (${env.orgId}, ${u.id}, 'finance', 'none') on conflict (user_id, module) do update set level = 'none'`;
    await sql.end();
    expect((await withCtx(env.as({ id: u.id, role: "staff" }), (tx) => tx.select().from(orderBook))).length).toBe(0);
    await expect(withCtx(env.as(env.sameer), (tx) => tx.delete(orderBookSyncs))).resolves.toBeDefined(); // no policy: deletes nothing
    await expect(withCtx(env.as(env.sameer), (tx) => tx.insert(orderBook).values({ ...row(9, "2027-05-05", 1), orgId: env.orgId, syncId: env.orgId }))).rejects.toThrow();
  });
});
