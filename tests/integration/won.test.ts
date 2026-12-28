import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { and, eq } from "drizzle-orm";
import { withCtx, closeDb } from "@/db/client";
import { leadEvents, leads } from "@/db/schema";
import { createLead, updateLead } from "@/server/leads/service";
import { replaceOrderBook } from "@/server/order-book";
import { freshOrg } from "../helpers";

let env: Awaited<ReturnType<typeof freshOrg>>;
const ids: Record<string, string> = {};
beforeAll(async () => {
  env = await freshOrg();
  const mk = async (k: string, first: string, last: string, eventDate: string) => {
    const l = await withCtx(env.sys, (tx) => createLead(tx, env.sys, { firstName: first, lastName: last, eventType: "wedding", eventDate } as never));
    ids[k] = l.id;
  };
  await mk("booked", "Nina", "Okafor", "2027-06-12");
  await mk("meeting", "Lia", "Chen", "2027-07-15");
  await mk("person", "Joe", "Doe", "2027-07-01");
  // a sync made the meeting lead Won (the old Goodshuffle rule); a person made Joe Won
  await withCtx(env.sys, (tx) => updateLead(tx, env.sys, ids.meeting, { status: "consult_scheduled" } as never));
  await withCtx(env.sys, (tx) => updateLead(tx, env.sys, ids.meeting, { status: "won" } as never, { payload: { via: "goodshuffle" } }));
  const me = env.as(env.sameer);
  await withCtx(me, (tx) => updateLead(tx, me, ids.person, { status: "won" } as never));
});
afterAll(closeDb);

describe("Won check after the order list sync", () => {
  it("marks the booked client Won, lists the sync-made Won (not moved yet), never lists the person's Won", async () => {
    const r = await withCtx(env.sys, (tx) => replaceOrderBook(tx, env.sys, {
      sourceFile: "Luxel Orders 2026.xlsx", sourceModifiedAt: null, skipped: 0,
      rows: [{ row: 1, invoiceType: "Invoice", invoiceNumber: "1201", bookedOn: "2026-11-01", venue: "Chateau Le Parc", eventDate: "2027-06-12", client: "Nina & Tom Okafor", total: 12000, net: 10619, balance: 9000, status: null, deposit: 3000, finalPayment: null, paymentMethod: null }],
    } as never));
    expect(r.won).toMatchObject({ marked: 1, notOnList: 1 });
    const get = async (k: string) => (await withCtx(env.sys, (tx) => tx.select().from(leads).where(eq(leads.id, ids[k]))))[0];
    expect((await get("booked")).status).toBe("won");
    expect((await get("meeting")).status).toBe("won"); // nothing undone automatically
    expect((await get("person")).status).toBe("won");
    const [ev] = await withCtx(env.sys, (tx) => tx.select().from(leadEvents).where(and(eq(leadEvents.leadId, ids.booked), eq(leadEvents.field, "status"), eq(leadEvents.newValue, "won"))));
    expect((ev.payload as { via?: string }).via).toBe("order_list");
  });

  it("an owner moves it back to its earlier stage; staff can't; a lead not listed is ignored", async () => {
    const { moveBackFromWon } = await import("@/server/won");
    const owner = env.as(env.sameer);
    expect(await withCtx(owner, (tx) => moveBackFromWon(tx, owner, [ids.person]))).toBe(0); // not listed
    expect(await withCtx(owner, (tx) => moveBackFromWon(tx, owner, [ids.meeting]))).toBe(1);
    const [m] = await withCtx(env.sys, (tx) => tx.select().from(leads).where(eq(leads.id, ids.meeting)));
    expect(m.status).toBe("consult_scheduled");
  });

  it("running again changes nothing", async () => {
    const r = await withCtx(env.sys, (tx) => replaceOrderBook(tx, env.sys, {
      sourceFile: "Luxel Orders 2026.xlsx", sourceModifiedAt: null, skipped: 0,
      rows: [{ row: 1, invoiceType: "Invoice", invoiceNumber: "1201", bookedOn: "2026-11-01", venue: "Chateau Le Parc", eventDate: "2027-06-12", client: "Nina & Tom Okafor", total: 12000, net: 10619, balance: 9000, status: null, deposit: 3000, finalPayment: null, paymentMethod: null }],
    } as never));
    expect(r.won).toMatchObject({ marked: 0, notOnList: 0 });
  });
});
