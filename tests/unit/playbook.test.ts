import { describe, it, expect } from "vitest";
import { anniversaryThisYear, budgetBucket, nextStep, quoteStepDue, speedBucket, venueKey, type ContactFacts, type PlaybookLead } from "@/lib/playbook";
import { clientEligibility, renderEmail, replyEligibility } from "@/lib/sms";

const now = new Date("2026-12-09T15:00:00Z");
const today = "2026-12-09";
const H = 3_600_000, D = 24 * H;
const lead = (o: Partial<PlaybookLead> = {}): PlaybookLead => ({
  status: "new", createdAt: new Date(now.getTime() - 3 * H), eventDate: "2027-06-12", proposalSentAt: null, wonAt: null,
  contactedAt: null, firstReplyAt: null, nextFollowUpAt: null, goodshuffleStatus: null, ...o,
});
const facts = (o: Partial<ContactFacts> = {}): ContactFacts => ({ lastOutboundAt: null, lastInboundAt: null, followUpsSinceQuote: 0, reviewAskedAt: null, anniversarySentAt: null, nextConsultAt: null, ...o });

describe("nextStep", () => {
  it("a new inquiry nobody has answered: send the first reply, now", () => {
    expect(nextStep(lead(), facts(), now, today)).toMatchObject({ purpose: "first_reply", urgency: "now", why: expect.stringContaining("3 hours ago") });
  });
  it("they wrote back and we haven't answered: reply comes first", () => {
    const s = nextStep(lead({ status: "proposal_sent", contactedAt: new Date(now.getTime() - 9 * D), proposalSentAt: new Date(now.getTime() - 8 * D) }), facts({ lastOutboundAt: new Date(now.getTime() - 5 * D), lastInboundAt: new Date(now.getTime() - 2 * H) }), now, today);
    expect(s).toMatchObject({ purpose: "reply", urgency: "now" });
  });
  it("quote follow-ups on day 2, 7 and 14, then keep-or-close", () => {
    const q = (days: number, sent: number) => nextStep(lead({ status: "proposal_sent", contactedAt: new Date(now.getTime() - 30 * D), proposalSentAt: new Date(now.getTime() - days * D) }), facts({ lastOutboundAt: new Date(now.getTime() - days * D), followUpsSinceQuote: sent }), now, today);
    expect(q(1, 0)).toMatchObject({ purpose: null, title: "Waiting on the client" });
    expect(q(2, 0)).toMatchObject({ purpose: "quote_follow_up", title: "Quote follow-up 1 of 3" });
    expect(q(8, 1)).toMatchObject({ purpose: "quote_follow_up", title: "Quote follow-up 2 of 3" });
    expect(q(10, 2)).toMatchObject({ purpose: null, title: "Waiting on the client" });
    expect(q(15, 2)).toMatchObject({ title: "Quote follow-up 3 of 3" });
    expect(q(22, 3)).toMatchObject({ purpose: null, title: "Decide: keep or close", urgency: "soon" });
  });
  it("a booked consultation points to the prep sheet", () => {
    expect(nextStep(lead({ status: "consult_scheduled", contactedAt: new Date(now.getTime() - 2 * D) }), facts({ lastOutboundAt: new Date(now.getTime() - 2 * D), nextConsultAt: new Date(now.getTime() + 20 * H) }), now, today)).toMatchObject({ href: "prep", urgency: "now" });
  });
  it("won: review ask after the event, anniversary note around the date, otherwise nothing", () => {
    const won = (eventDate: string, f: Partial<ContactFacts> = {}, wonAt = new Date("2026-01-10T12:00:00Z")) => nextStep(lead({ status: "won", eventDate, wonAt, contactedAt: wonAt }), facts(f), now, today);
    expect(won("2027-05-01")).toMatchObject({ purpose: null, title: "Booked" });
    expect(won("2026-12-01")).toMatchObject({ purpose: "review", urgency: "now" });
    expect(won("2026-12-01", { reviewAskedAt: new Date("2026-12-03T12:00:00Z") })).toMatchObject({ purpose: null });
    expect(won("2025-12-15", {}, new Date("2025-03-01T12:00:00Z"))).toMatchObject({ purpose: "anniversary" });
    expect(won("2025-12-15", { anniversarySentAt: new Date("2026-12-08T12:00:00Z") }, new Date("2025-03-01T12:00:00Z"))).toMatchObject({ purpose: null });
    // booked over 2 years ago: no anniversary (CASL)
    expect(won("2024-12-15", {}, new Date("2024-01-01T12:00:00Z"))).toMatchObject({ purpose: null });
  });
  it("closed leads have nothing to do", () => {
    expect(nextStep(lead({ status: "lost" }), facts(), now, today)).toMatchObject({ purpose: null, urgency: "none" });
  });
});

describe("helpers", () => {
  it("quoteStepDue", () => {
    const sent = new Date(now.getTime() - 7 * D);
    expect(quoteStepDue(sent, 0, now)?.step).toBe(1);
    expect(quoteStepDue(sent, 1, now)?.step).toBe(2);
    expect(quoteStepDue(sent, 2, now)).toBeNull();
    expect(quoteStepDue(sent, 3, now)).toBeNull();
  });
  it("venueKey groups spellings of the same venue", () => {
    expect(venueKey("The Royal Ambassador Banquet Hall")).toBe(venueKey("Royal Ambassador"));
    expect(venueKey("Paradise Banquet & Convention Centre")).toBe("paradise");
    expect(venueKey("Paradise Banquet & Convetion center")).toBe(venueKey("Paradise Banquet Hall"));
    expect(venueKey("Hall")).toBeNull();
    expect(venueKey(null)).toBeNull();
  });
  it("anniversary on Feb 29 falls on Feb 28", () => expect(anniversaryThisYear("2024-02-29", "2026-01-01")).toBe("2026-02-28"));
  it("buckets", () => {
    expect(speedBucket(new Date(0), new Date(30 * 60_000))).toBe("Within 1 hour");
    expect(speedBucket(new Date(0), null)).toBe("No reply logged");
    expect(budgetBucket(8000)).toBe("$7.5k–15k");
    expect(budgetBucket(null)).toBe("Not known");
  });
});

describe("CASL for clients and replies", () => {
  it("client messages: booked clients only, 2 years from booking or event, never after opt-out", () => {
    const base = { status: "won" as const, wonAt: new Date("2025-06-01T12:00:00Z"), eventDate: "2026-06-01", optOutAt: null, contact: "a@b.co" };
    expect(clientEligibility(base, now).ok).toBe(true);
    expect(clientEligibility({ ...base, status: "lost" }, now).ok).toBe(false);
    expect(clientEligibility({ ...base, optOutAt: now }, now).ok).toBe(false);
    expect(clientEligibility({ ...base, wonAt: new Date("2024-01-01T12:00:00Z"), eventDate: "2024-06-01" }, now).ok).toBe(false);
  });
  it("replies: allowed after they wrote to us, even past the inquiry window", () => {
    const l = { status: "contacted" as const, createdAt: new Date("2025-01-01T12:00:00Z"), wonAt: null, eventDate: null, email: "a@b.co", emailOptOutAt: null };
    expect(replyEligibility(l, null, now, 183).ok).toBe(false);
    expect(replyEligibility(l, new Date(now.getTime() - 3 * D), now, 183).ok).toBe(true);
    expect(replyEligibility({ ...l, emailOptOutAt: now }, new Date(now.getTime() - 3 * D), now, 183).ok).toBe(false);
  });
  it("{review_link} is filled from settings, or flagged when missing", () => {
    const l = { firstName: "Sofia", eventType: "wedding" as const, eventDate: null, venueName: null };
    expect(renderEmail({ subject: "x", body: "Review: {review_link}" }, l, { senderName: "Luxel", signature: "", unsubscribeUrl: "", reviewUrl: "https://g.page/r/abc/review" }).body).toBe("Review: https://g.page/r/abc/review");
    expect(renderEmail({ subject: "x", body: "Review: {review_link}" }, l, { senderName: "Luxel", signature: "", unsubscribeUrl: "" }).body).toContain("add it in Settings");
  });
});

import { ACTION_LABELS } from "@/lib/playbook";

describe("next step wording", () => {
  const now = new Date("2026-12-26T15:00:00Z"), today = "2026-12-26", H = 3_600_000, D = 24 * H;
  const base = { status: "contacted" as const, createdAt: new Date(now.getTime() - 5 * D), eventDate: "2027-03-27", proposalSentAt: null, wonAt: null, contactedAt: new Date(now.getTime() - 3 * D), firstReplyAt: null, goodshuffleStatus: null };
  const f = { lastOutboundAt: null, lastInboundAt: null, followUpsSinceQuote: 0, reviewAskedAt: null, anniversarySentAt: null, nextConsultAt: null };
  it("names the person and says when we last spoke", () => {
    const s = nextStep({ ...base, nextFollowUpAt: new Date(now.getTime() - 16 * H), firstName: "Arjun", lastContactedAt: new Date(now.getTime() - 3 * D) }, f, now, today);
    expect(s).toMatchObject({ purpose: "reminder", title: "Check in with Arjun", urgency: "now" });
    expect(s.why).toBe("Follow-up was due 16 hours ago. Last contact 3 days ago.");
    expect(ACTION_LABELS[s.purpose!]).toBe("Draft check-in");
  });
  it("falls back to plain wording without a name or contact history", () => {
    const s = nextStep({ ...base, nextFollowUpAt: null }, f, now, today);
    expect(s).toMatchObject({ title: "Follow up", why: "No follow-up is set." });
  });
});
