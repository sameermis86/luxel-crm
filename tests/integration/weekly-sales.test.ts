import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withCtx, closeDb } from "@/db/client";
import { createLead, updateLead, setFollowUp, logActivity } from "@/server/leads/service";
import { weeklySales } from "@/server/reports/weekly-sales";
import { freshOrg } from "../helpers";

let env: Awaited<ReturnType<typeof freshOrg>>;
const at = (iso: string) => new Date(iso);

beforeAll(async () => {
  env = await freshOrg();
  const mk = (first: string, createdAt: Date, channel: "quote_builder" | "contact_us_form") =>
    withCtx(env.sys, (tx) => createLead(tx, env.sys, { firstName: first, lastName: "T", eventType: "wedding", captureChannel: channel } as never, { createdAt, now: createdAt }));
  const a = await mk("A", at("2026-12-01T15:00:00Z"), "quote_builder");
  await mk("B", at("2026-12-02T15:00:00Z"), "contact_us_form");
  await mk("C", at("2026-11-25T15:00:00Z"), "quote_builder"); // previous week
  await withCtx(env.sys, async (tx) => {
    await logActivity(tx, env.sys, a.id, { kind: "call", direction: "outbound", summary: "intro", occurredAt: at("2026-12-01T17:00:00Z") }, at("2026-12-01T17:00:00Z"));
    await updateLead(tx, env.sys, a.id, { goodshuffleStatus: "signed" }, { now: at("2026-12-03T15:00:00Z") });
    await setFollowUp(tx, env.sys, a.id, { dueAt: at("2026-12-04T15:00:00Z") }, at("2026-12-03T15:00:00Z"));
  });
});
afterAll(closeDb);

describe("weekly sales report", () => {
  it("counts the week (Toronto), compares with the previous week, and holds no names", async () => {
    const r = await withCtx(env.sys, (tx) => weeklySales(tx, "2026-11-30", at("2026-12-09T15:00:00Z")));
    expect(r.week).toMatchObject({ start: "2026-11-30", end: "2026-12-06" });
    expect(r.newLeads).toMatchObject({ total: 2, previousWeek: 1 });
    expect(r.firstContact.contacted).toBe(1);
    expect(r.statusChanges.thisWeek.contacted).toBe(1);
    expect(r.goodshuffle.stageChanges.signed).toBe(1);
    expect(r.activity).toContainEqual({ kind: "call", direction: "outbound", n: 1 });
    expect(r.now.overdueFollowUps).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(r)).not.toMatch(/"(A|B|C)"|firstName|email|phone/);
  });
});
