import { describe, it, expect } from "vitest";
import { copilot, type CopilotLead } from "@/lib/copilot";
import { nextStep, type ContactFacts } from "@/lib/playbook";

const now = new Date("2026-12-28T15:00:00Z");
const DAY = 86_400_000;
const ago = (d: number) => new Date(now.getTime() - d * DAY);
const base: CopilotLead & { wonAt: Date | null; firstReplyAt: Date | null } = {
  wonAt: null, firstReplyAt: null,
  status: "contacted", firstName: "Arjun", createdAt: ago(30), contactedAt: ago(20), lastContactedAt: ago(5), nextFollowUpAt: new Date(now.getTime() + 2 * DAY),
  proposalSentAt: null, goodshuffleStatus: null, eventDate: "2027-03-27", phone: "4165550100", email: "a@example.com", smsOptOutAt: null, emailOptOutAt: null, ownerId: null,
};
const facts: ContactFacts = { lastOutboundAt: ago(5), lastInboundAt: null, followUpsSinceQuote: 0, reviewAskedAt: null, anniversarySentAt: null, nextConsultAt: null };
const cfg = { staleContactDays: 14, suggestedFollowUp: new Date(now.getTime() + 3 * DAY) };
const run = (l: Partial<typeof base>, f: Partial<ContactFacts> = {}, check: { busy: boolean; booked: number } | null = null) => {
  const L = { ...base, ...l }, F = { ...facts, ...f };
  return copilot(L, F, nextStep(L, F, now, "2026-12-28"), check, now, cfg);
};
const ids = (c: ReturnType<typeof run>) => [c.suggestions.map((s) => s.id), c.risks.map((r) => r.id)];

describe("Copilot", () => {
  it("a lead on track: nothing to suggest or flag", () => {
    expect(ids(run({}))).toEqual([[], []]);
  });

  it("overdue follow-up: flags it and offers the usual next one from settings", () => {
    const c = run({ nextFollowUpAt: ago(3) });
    expect(c.risks.map((r) => r.id)).toContain("overdue");
    const s = c.suggestions.find((x) => x.id === "set_follow_up")!;
    expect(s.action).toEqual({ kind: "follow_up", dueAt: cfg.suggestedFollowUp.toISOString() });
    expect(c.draft?.purpose).toBe("reminder"); // the check-in draft; a person sends it
  });

  it("no contact for the configured number of days is at risk", () => {
    expect(run({ lastContactedAt: ago(15) }, { lastOutboundAt: ago(15) }).risks.map((r) => r.id)).toContain("stale");
    expect(run({ lastContactedAt: ago(13) }, { lastOutboundAt: ago(13) }).risks.map((r) => r.id)).not.toContain("stale");
  });

  it("stage behind the facts: contacted but New, quoted in Goodshuffle but not Quote out", () => {
    expect(ids(run({ status: "new" }))[0]).toContain("mark_contacted");
    const q = run({ goodshuffleStatus: "quote_sent" });
    expect(q.suggestions.find((s) => s.id === "mark_quoted")?.action).toEqual({ kind: "status", status: "proposal_sent" });
  });

  it("three quote follow-ups and three weeks of silence: offers Lost (no response)", () => {
    const c = run({ status: "proposal_sent", proposalSentAt: ago(25) }, { followUpsSinceQuote: 3 });
    expect(c.suggestions.find((s) => s.id === "close_no_response")?.action).toEqual({ kind: "status", status: "lost", lostReason: "no_response" });
  });

  it("never suggests anything on a Won lead, and never infers Won", () => {
    const c = run({ status: "won", goodshuffleStatus: "signed", nextFollowUpAt: ago(10), lastContactedAt: ago(60) }, { lastOutboundAt: ago(60) });
    expect(c.suggestions).toEqual([]);
    expect(c.risks).toEqual([]);
    const all = [run({ goodshuffleStatus: "signed" }), run({ status: "proposal_sent", proposalSentAt: ago(3) })].flatMap((x) => x.suggestions);
    expect(all.some((s) => s.action.kind === "status" && s.action.status === "won")).toBe(false);
  });

  it("flags a full date, an unanswered message, and both opt-outs (no draft then)", () => {
    const c = run({ smsOptOutAt: ago(1), emailOptOutAt: ago(1) }, { lastInboundAt: ago(1), lastOutboundAt: ago(5) }, { busy: true, booked: 2 });
    expect(c.risks.map((r) => r.id)).toEqual(expect.arrayContaining(["date_full", "unanswered", "opted_out"]));
    expect(c.draft).toBeNull();
  });
});
