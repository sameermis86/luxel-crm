import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withCtx, closeDb } from "@/db/client";
import { createLead } from "@/server/leads/service";
import { clientFor } from "@/server/client360";
import { freshOrg, addUser, ownerSql } from "../helpers";

let env: Awaited<ReturnType<typeof freshOrg>>;
let leadId: string, otherId: string;
const ALL = { finance: true, ops: true, floral: true };

beforeAll(async () => {
  env = await freshOrg();
  const a = await withCtx(env.sys, (tx) => createLead(tx, env.sys, { firstName: "Nina", lastName: "Okafor", email: "nina.okafor@example.com", eventType: "wedding", eventDate: "2027-06-12" } as never));
  const b = await withCtx(env.sys, (tx) => createLead(tx, env.sys, { firstName: "Nina", lastName: "Okafor", email: "Nina.Okafor@example.com", eventType: "other", eventDate: "2028-06-12" } as never));
  leadId = a.id; otherId = b.id;
  const sql = ownerSql();
  await sql`update leads set goodshuffle_project = '5150' where id = ${leadId}`;
  await sql`insert into finance_contracts (org_id, project, lead_id, name, client, event_date, status, total, paid, balance) values (${env.orgId}, '5150', ${leadId}, 'Okafor wedding', 'Nina Okafor', '2027-06-12', 'Signed', 12000, 3000, 9000)`;
  const [sync] = await sql`insert into order_book_syncs (org_id, source_file, rows) values (${env.orgId}, 'Luxel Orders.xlsx', 1) returning id`;
  await sql`insert into order_book (org_id, row, event_date, client, total, balance, booked_on, sync_id) values (${env.orgId}, 1, '2027-06-12', 'Nina Okafor', 12000, 9000, '2026-11-01', ${sync.id})`;
  await sql.end();
});
afterAll(closeDb);

describe("client 360 (database)", () => {
  it("gathers the client's other inquiries by email, the contract and the order list row", async () => {
    const me = env.as(env.sameer);
    const c = (await withCtx(me, (tx) => clientFor(tx, leadId, ALL)))!;
    expect(c.others.map((o) => o.id)).toContain(otherId);
    expect(c.contract).toMatchObject({ project: "5150", balance: 9000 });
    expect(c.booking).toMatchObject({ total: 12000, bookedOn: "2026-11-01" });
    expect(c.bookingMatch).toBe("date_and_name");
  });

  it("two order list rows with the same date and name: no guess", async () => {
    const sql = ownerSql();
    const [s] = await sql`select id from order_book_syncs where org_id = ${env.orgId} limit 1`;
    await sql`insert into order_book (org_id, row, event_date, client, total, sync_id) values (${env.orgId}, 2, '2027-06-12', 'Okafor family', 500, ${s.id})`;
    await sql.end();
    const me = env.as(env.sameer);
    const c = (await withCtx(me, (tx) => clientFor(tx, leadId, ALL)))!;
    expect(c.booking).toBeUndefined();
  });

  it("without Finance access: no money at all, even if asked for (RLS)", async () => {
    const u = await addUser(env.orgId, "Seller", "staff");
    const sql = ownerSql();
    await sql`insert into user_access (org_id, user_id, module, level) values (${env.orgId}, ${u.id}, 'finance', 'none') on conflict (user_id, module) do update set level = 'none'`;
    await sql.end();
    const seller = env.as({ id: u.id, role: "staff" });
    const hidden = (await withCtx(seller, (tx) => clientFor(tx, leadId, { finance: false, ops: false, floral: false })))!;
    expect(hidden.contract).toBeUndefined();
    const forced = (await withCtx(seller, (tx) => clientFor(tx, leadId, ALL)))!;
    expect(forced.contract).toBeUndefined();
    expect(forced.booking).toBeUndefined();
  });
});
