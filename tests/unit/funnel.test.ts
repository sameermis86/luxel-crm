import { describe, it, expect } from "vitest";
import { allowedOrigin, funnelEventSchema, funnelRows } from "@/lib/funnel";

describe("funnel events", () => {
  it("accepts only luxeldecor.com and Wix's embed host, over https", () => {
    expect(allowedOrigin("https://www.luxeldecor.com")).toBe(true);
    expect(allowedOrigin("https://luxeldecor.com")).toBe(true);
    expect(allowedOrigin("https://sameermis86-wixsite-com.filesusr.com")).toBe(true);
    expect(allowedOrigin("http://localhost:3000")).toBe(true);
    expect(allowedOrigin("http://www.luxeldecor.com")).toBe(false);
    expect(allowedOrigin("https://evil.com")).toBe(false);
    expect(allowedOrigin("https://luxeldecor.com.evil.com")).toBe(false);
    expect(allowedOrigin(null)).toBe(false);
    expect(allowedOrigin("https://partner.example", ["partner.example"])).toBe(true);
  });
  it("validates strictly: known events and steps only, and no extra fields such as an email", () => {
    const ok = { tool: "estimator", session: "abc12345XYZ", event: "step_viewed", step: "style", context: "weddings" };
    expect(funnelEventSchema.safeParse(ok).success).toBe(true);
    expect(funnelEventSchema.safeParse({ ...ok, email: "a@b.c" }).success).toBe(false);
    expect(funnelEventSchema.safeParse({ ...ok, step: "<script>" }).success).toBe(false);
    expect(funnelEventSchema.safeParse({ ...ok, session: "short" }).success).toBe(false);
    expect(funnelEventSchema.safeParse({ ...ok, event: "purchase" }).success).toBe(false);
  });
  it("builds funnel rows as a share of visits that started", () => {
    const rows = funnelRows([
      { event: "tool_viewed", step: "", visits: 100 },
      { event: "tool_started", step: "", visits: 40 },
      { event: "step_viewed", step: "details", visits: 36 },
      { event: "step_viewed", step: "contact", visits: 20 },
      { event: "lead_captured", step: "contact", visits: 10 },
    ]);
    const by = Object.fromEntries(rows.map((r) => [r.key, r]));
    expect(by.started.ofStarted).toBe(1);
    expect(by.contact.ofStarted).toBe(0.5);
    expect(by.contact_given.fromPrevious).toBe(0.5);
    expect(by.review.visits).toBe(0);
  });
});
