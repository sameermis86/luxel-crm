import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withCtx, closeDb } from "@/db/client";
import { auditLog, venueMerges } from "@/db/schema";
import { createLead, updateLead } from "@/server/leads/service";
import { mergeVenues, saveVenueNotes, unmergeVenue, venueDetail, venueList } from "@/server/venues";
import { winLoss } from "@/server/sales-insights";
import { addUser, freshOrg, ownerSql, rejectsWith } from "../helpers";

let env: Awaited<ReturnType<typeof freshOrg>>;
const today = "2026-12-10";
const owner = () => env.as(env.sameer);

beforeAll(async () => {
  env = await freshOrg();
  const add = async (venueName: string, won: boolean) => {
    const l = await withCtx(env.sys, (tx) => createLead(tx, env.sys, { firstName: "Test", lastName: venueName.slice(0, 5), eventType: "wedding", venueName }));
    await withCtx(owner(), (tx) => updateLead(tx, owner(), l.id, won ? { status: "won" } : { status: "lost", lostReason: "price" }));
  };
  await add("Paradise Banquet Hall", true);
  await add("Paradise Banquet Hall", false);
  await add("Paradise Event Centre (Vaughan)", true);
  await add("Royal Ambassador", false);
});
afterAll(closeDb);

describe("venue merges", () => {
  it("group two venues as one everywhere, keep the main name, move notes over, and undo cleanly", async () => {
    const before = await withCtx(env.sys, (tx) => venueList(tx, today));
    const other = before.find((v) => v.name.startsWith("Paradise Event"))!;
    expect(before.find((v) => v.key === "paradise")!.inquiries).toBe(2);

    await withCtx(owner(), (tx) => saveVenueNotes(tx, owner(), { key: other.key, name: other.name, address: null, contact: null, loadIn: "Dock at the back", notes: null }));
    await withCtx(owner(), (tx) => mergeVenues(tx, owner(), { from: other.key, into: "paradise" }));

    const after = await withCtx(env.sys, (tx) => venueList(tx, today));
    expect(after.find((v) => v.key === other.key)).toBeUndefined();
    expect(after.find((v) => v.key === "paradise")).toMatchObject({ name: "Paradise Banquet Hall", inquiries: 3, won: 2, hasNotes: true });

    // the merged-away key opens the venue it now belongs to
    const d = await withCtx(env.sys, (tx) => venueDetail(tx, other.key));
    expect(d).toMatchObject({ key: "paradise", name: "Paradise Banquet Hall", merged: [{ key: other.key, name: other.name, direct: true }] });
    expect(d!.note!.loadIn).toBe("Dock at the back");

    const wl = await withCtx(env.sys, (tx) => winLoss(tx, new Date(Date.now() - 86_400_000), new Date(Date.now() + 86_400_000)));
    expect(wl.byVenue.find((g) => g.key === "paradise")).toMatchObject({ won: 2, lost: 1, label: "Paradise Banquet Hall" });

    const audits = await withCtx(env.sys, (tx) => tx.select().from(auditLog));
    expect(audits.some((a) => a.action === "venue.merged")).toBe(true);

    await withCtx(owner(), (tx) => unmergeVenue(tx, owner(), other.key));
    const undone = await withCtx(env.sys, (tx) => venueList(tx, today));
    expect(undone.find((v) => v.key === "paradise")!.inquiries).toBe(2);
    expect(undone.find((v) => v.key === other.key)!.inquiries).toBe(1);
  });

  it("follows chains, refuses loops and double merges", async () => {
    await withCtx(owner(), (tx) => mergeVenues(tx, owner(), { from: "royal ambassador", into: "paradise" }));
    await expect(withCtx(owner(), (tx) => mergeVenues(tx, owner(), { from: "paradise", into: "royal ambassador" }))).rejects.toThrow(/different venue/);
    await expect(withCtx(owner(), (tx) => mergeVenues(tx, owner(), { from: "royal ambassador", into: "paradise" }))).rejects.toThrow(/already merged/);
    const ev = (await withCtx(env.sys, (tx) => venueList(tx, today))).find((v) => v.name.startsWith("Paradise Event"))!;
    await withCtx(owner(), (tx) => mergeVenues(tx, owner(), { from: "paradise", into: ev.key }));
    const d = await withCtx(env.sys, (tx) => venueDetail(tx, "royal ambassador"));
    expect(d!.key).toBe(ev.key);
    expect(d!.leads.length).toBe(4);
    expect(d!.merged.map((m) => [m.key, m.direct])).toEqual(expect.arrayContaining([["paradise", true], ["royal ambassador", false]]));
  });

  it("view-only users can see merges but not make them", async () => {
    const viewer = await addUser(env.orgId, "Vera", "staff");
    const sql = ownerSql();
    await sql`insert into user_access (org_id, user_id, module, level) values (${env.orgId}, ${viewer.id}, 'sales', 'view')`;
    await sql.end();
    const ctx = env.as(viewer);
    expect((await withCtx(ctx, (tx) => tx.select().from(venueMerges))).length).toBeGreaterThan(0);
    await rejectsWith(withCtx(ctx, (tx) => unmergeVenue(tx, ctx, "paradise")), /merged|row-level security/);
    await rejectsWith(withCtx(ctx, (tx) => tx.insert(venueMerges).values({ orgId: env.orgId, fromKey: "x y z", intoKey: "paradise", fromName: "X" })), /row-level security/);
  });
});
