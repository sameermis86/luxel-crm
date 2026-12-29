import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { withCtx, closeDb, systemCtx } from "@/db/client";
import { leads } from "@/db/schema";
import { createLead, updateLead } from "@/server/leads/service";
import { replaceOrderBook } from "@/server/order-book";
import { freshOrg, ownerSql } from "../helpers";

let env: Awaited<ReturnType<typeof freshOrg>>;
const ids: Record<string, string> = {};
const sync = (rows: unknown[]) => withCtx(env.sys, (tx) => replaceOrderBook(tx, env.sys, { sourceFile: "Luxel Orders 2026.xlsx", sourceModifiedAt: null, skipped: 0, rows } as never));
const booked = { row: 1, invoiceType: "Invoice", invoiceNumber: "1201", bookedOn: "2026-11-01", venue: "Chateau Le Parc", eventDate: "2027-06-12", client: "Nina & Tom Okafor", total: 12000, net: 10619, balance: 9000, status: null, deposit: 3000, finalPayment: null, paymentMethod: null };

beforeAll(async () => {
  env = await freshOrg();
  const mk = async (k: string, input: Record<string, unknown>) => { ids[k] = (await withCtx(env.sys, (tx) => createLead(tx, env.sys, { eventType: "wedding", ...input } as never))).id; };
  await mk("booked", { firstName: "Nina", lastName: "Okafor", eventDate: "2027-06-12" });
  // the old Setmore rule: a meeting created as Won (no event date)
  const setmore = systemCtx(env.orgId);
  ids.meeting = (await withCtx(setmore, (tx) => createLead(tx, setmore, { firstName: "Lia", lastName: "Chen", eventType: "wedding", status: "won", sourceDetail: "Setmore booking" } as never))).id;
  // a Goodshuffle-signed contract (Won by the Goodshuffle sync) that also came in as a Setmore meeting
  ids.contract = (await withCtx(setmore, (tx) => createLead(tx, setmore, { firstName: "Ana", lastName: "Ruiz", eventType: "wedding", status: "won", sourceDetail: "Setmore booking", eventDate: "2027-09-01" } as never))).id;
  const sql = ownerSql();
  await sql`update leads set goodshuffle_status = 'signed' where id = ${ids.contract}`;
  await sql.end();
  await mk("gsWon", { firstName: "Joe", lastName: "Doe", eventDate: "2027-07-01" });
  await withCtx(env.sys, (tx) => updateLead(tx, env.sys, ids.gsWon, { status: "won" } as never, { payload: { via: "goodshuffle" } }));
});
afterAll(closeDb);

describe("Won check after the order list sync", () => {
  it("moves the Setmore meeting back, keeps Goodshuffle Wons, and only counts booked rows (cross-check)", async () => {
    const r = await sync([booked]);
    expect(r.won).toMatchObject({ onListNotWon: 1, marked: 0, movedBack: 1 });
    const get = async (k: string) => (await withCtx(env.sys, (tx) => tx.select().from(leads).where(eq(leads.id, ids[k]))))[0];
    expect((await get("booked")).status).toBe("new"); // on the list, but only Goodshuffle or a person makes it Won
    expect((await get("meeting")).status).toBe("consult_held");
    expect((await get("contract")).status).toBe("won"); // Setmore lead with a Goodshuffle Signed contract
    expect((await get("gsWon")).status).toBe("won");
  });

  it("the review list shows what the check moved back", async () => {
    const { movedBackForReview } = await import("@/server/won");
    const review = await withCtx(env.sys, (tx) => movedBackForReview(tx));
    expect(review.map((r) => r.lastName)).toEqual(["Chen"]);
  });

  it("running again changes nothing", async () => {
    const r = await sync([booked]);
    expect(r.won).toMatchObject({ movedBack: 0 });
  });
});
