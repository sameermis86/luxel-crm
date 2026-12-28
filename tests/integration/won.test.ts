import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { and, eq } from "drizzle-orm";
import { withCtx, closeDb, systemCtx } from "@/db/client";
import { leadEvents, leads } from "@/db/schema";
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
  it("marks the booked client Won, moves sync-made Wons not on the list back (Setmore meeting, Goodshuffle calendar)", async () => {
    const r = await sync([booked]);
    expect(r.won).toMatchObject({ marked: 1, movedBack: 3 });
    const get = async (k: string) => (await withCtx(env.sys, (tx) => tx.select().from(leads).where(eq(leads.id, ids[k]))))[0];
    expect((await get("booked")).status).toBe("won");
    expect((await get("meeting")).status).toBe("consult_held"); // no bookings on record: the safe default
    expect((await get("contract")).status).toBe("consult_held"); // Setmore-made, Goodshuffle tag or not
    expect((await get("gsWon")).status).toBe("proposal_sent"); // Goodshuffle calendar Won, not on the list
    const [ev] = await withCtx(env.sys, (tx) => tx.select().from(leadEvents).where(and(eq(leadEvents.leadId, ids.booked), eq(leadEvents.field, "status"), eq(leadEvents.newValue, "won"))));
    expect((ev.payload as { via?: string }).via).toBe("order_list");
  });

  it("the review list shows what the check moved back, with names on the list nearby", async () => {
    const { movedBackForReview } = await import("@/server/won");
    const review = await withCtx(env.sys, (tx) => movedBackForReview(tx));
    const ids = review.map((r) => r.id);
    expect(ids).toContain(ids.find((x) => x === review.find((r) => r.lastName === "Doe")?.id));
    expect(review.find((r) => r.lastName === "Doe")!.status).toBe("proposal_sent");
    expect(review.every((r) => r.status !== "won")).toBe(true);
  });

  it("running again changes nothing", async () => {
    const r = await sync([booked]);
    expect(r.won).toMatchObject({ marked: 0, movedBack: 0 });
  });
});

describe("one-time full clean-up (?won=all)", () => {
  it("marks every client on the list Won, any date, Lost included; the daily check doesn't", async () => {
    const mk = async (first: string, last: string, eventDate: string) => (await withCtx(env.sys, (tx) => createLead(tx, env.sys, { firstName: first, lastName: last, eventType: "wedding", eventDate } as never))).id;
    const past = await mk("Paula", "Mendes", "2026-08-15");
    const lost = await mk("Rita", "Varga", "2027-10-02");
    await withCtx(env.sys, (tx) => updateLead(tx, env.sys, lost, { status: "lost", lostReason: "no_response" } as never));
    const rows = [
      booked,
      { ...booked, row: 2, invoiceNumber: "0901", eventDate: "2026-08-15", client: "Paula Mendes" },
      { ...booked, row: 3, invoiceNumber: "1302", eventDate: "2027-10-02", client: "Rita & Sam Varga" },
    ];
    const daily = await sync(rows);
    expect(daily.won).toMatchObject({ marked: 0, lostOnList: 1 }); // past row ignored, Lost left
    const status = async (id: string) => (await withCtx(env.sys, (tx) => tx.select().from(leads).where(eq(leads.id, id))))[0].status;
    expect(await status(past)).toBe("new");
    const r = await withCtx(env.sys, (tx) => replaceOrderBook(tx, env.sys, { sourceFile: "Luxel Orders 2026.xlsx", sourceModifiedAt: null, skipped: 0, rows } as never, { allDates: true, includeLost: true }));
    expect(r.won).toMatchObject({ marked: 2 });
    expect(await status(past)).toBe("won");
    expect(await status(lost)).toBe("won");
  });
});
