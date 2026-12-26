import { describe, it, expect } from "vitest";
import { change, dashboardInsights, hours, type InsightInput } from "@/lib/dashboard-insights";
import { priorPeriod } from "@/lib/metrics";

const base: InsightInput = {
  rangeDays: 30,
  leads: { value: 27, prior: 18, href: "/leads?a" },
  channels: [{ label: "Quote Builder", value: 12, prior: 8, href: "/leads?qb" }, { label: "Contact form", value: 6, prior: 6, href: "/leads?cf" }],
  speed: { n: 20, median: 30, in4: 2 },
  bySpeed: [{ key: "Within 1 hour", won: 4, lost: 2 }, { key: "1–4 hours", won: 1, lost: 1 }, { key: "4–24 hours", won: 1, lost: 4 }, { key: "Over a day", won: 0, lost: 3 }],
  actions: [{ key: "reply_new", title: "Reply to new inquiries", count: 6, href: "/leads?new" }, { key: "overdue", title: "Overdue follow-ups", count: 17, href: "/leads?od", oldestDays: 46 }, { key: "chase_quotes", title: "Chase quotes", count: 3, href: "/leads?cq" }],
};

describe("dashboard insights", () => {
  it("slow replies lead, with the win-rate gap when both groups have enough decided leads", () => {
    const [speed, backlog, flow] = dashboardInsights(base);
    expect(speed).toMatchObject({ key: "speed", tone: "urgent", title: "First replies take 30 h (typical)", action: { label: "Reply to 6 new inquiries", href: "/leads?new" } });
    expect(speed.body).toBe("Leads answered within 4 hours win 63%; later ones 13% (last 12 months).");
    expect(backlog).toMatchObject({ key: "backlog", title: "17 overdue follow-ups", action: { href: "/leads?od" } });
    expect(backlog.body).toMatch(/^The oldest has waited 46 days\./);
    expect(flow).toMatchObject({ key: "flow", tone: "good", title: "27 leads, +50% vs the previous 30 days", action: { label: "See Quote Builder leads", href: "/leads?qb" } });
  });
  it("never claims a win-rate gap from a small sample", () => {
    const [speed] = dashboardInsights({ ...base, bySpeed: [{ key: "Within 1 hour", won: 2, lost: 1 }, { key: "Over a day", won: 0, lost: 6 }] });
    expect(speed.body).toBe("Only 10% of inquiries got a reply within 4 hours.");
  });
  it("stays quiet when replies are fast, and skips the flow card with nothing to compare against", () => {
    const out = dashboardInsights({ ...base, speed: { n: 20, median: 2, in4: 15 }, leads: { ...base.leads, prior: 0 } });
    expect(out.map((i) => i.key)).toEqual(["backlog"]);
  });
  it("formats changes and durations plainly", () => {
    expect(change(27, 18).label).toBe("+50%");
    expect(change(9, 12).label).toBe("−25%");
    expect(change(5, 0)).toEqual({ pct: null, label: "new this period" });
    expect(hours(0.5)).toBe("30 min");
    expect(hours(73.8)).toBe("3 days");
  });
  it("compares with the same number of days just before, counted to today", () => {
    expect(priorPeriod({ from: "2026-12-01", to: "2026-12-31" } as any, "2026-12-25")).toEqual({ from: "2026-11-06", to: "2026-11-30", days: 25 });
    expect(priorPeriod({ from: "2026-11-26", to: "2026-12-25" } as any, "2026-12-25")).toEqual({ from: "2026-10-27", to: "2026-11-25", days: 30 });
  });
});
