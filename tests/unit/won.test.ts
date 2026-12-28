import { describe, it, expect } from "vitest";
import { wonPlan, unwinTarget, type WonCandidate, type OrderRowLike } from "@/lib/won";

const lead = (o: Partial<WonCandidate>): WonCandidate => ({
  id: o.id ?? "x", recordId: o.recordId ?? "LX-" + (o.id ?? "x"), firstName: null, lastName: null, partnerName: null, emailNormalized: null, phoneE164: null,
  eventDate: null, status: "contacted", goodshuffleStatus: null, wonByPerson: false, priorStatus: null, ...o,
});
const row = (o: Partial<OrderRowLike>): OrderRowLike => ({ id: o.id ?? "r", client: null, eventDate: "2027-06-12", venue: null, invoiceNumber: null, ...o });

describe("Won comes only from the order list (or a person)", () => {
  it("a booked row marks its lead Won; same date, different name doesn't", () => {
    const p = wonPlan([row({ client: "Nina Okafor" })], [
      lead({ id: "a", firstName: "Nina", lastName: "Okafor", eventDate: "2027-06-12", status: "proposal_sent" }),
      lead({ id: "b", firstName: "Sara", lastName: "Kim", eventDate: "2027-06-12", status: "consult_held" }),
    ]);
    expect(p.win.map((w) => [w.leadId, w.from])).toEqual([["a", "proposal_sent"]]);
    expect(p.unmatched).toEqual([]);
  });

  it("a meeting made Won by a sync, not on the list, is listed with its stage before", () => {
    const p = wonPlan([row({ client: "Someone Else", eventDate: "2027-01-01" })], [
      lead({ id: "m", firstName: "Lia", lastName: "Chen", eventDate: "2027-05-01", status: "won", priorStatus: "consult_scheduled" }),
      lead({ id: "g", firstName: "Ana", lastName: "Ruiz", eventDate: "2027-05-02", status: "won", goodshuffleStatus: "action_needed" }),
    ]);
    expect(p.notOnList.map((u) => [u.leadId, u.to]).sort()).toEqual([["g", "proposal_sent"], ["m", "consult_scheduled"]]);
  });

  it("never undoes a person's Won, a Won on the list, or an event before the list starts", () => {
    const p = wonPlan([row({ client: "Nina Okafor", eventDate: "2027-06-12" })], [
      lead({ id: "p", firstName: "Joe", lastName: "Doe", eventDate: "2027-07-01", status: "won", wonByPerson: true }),
      lead({ id: "o", firstName: "Nina", lastName: "Okafor", eventDate: "2027-06-12", status: "won" }),
      lead({ id: "old", firstName: "Old", lastName: "Event", eventDate: "2026-09-01", status: "won" }),
      lead({ id: "nd", firstName: "No", lastName: "Date", status: "won" }),
    ]);
    expect(p.notOnList).toEqual([]);
    expect(p.win).toEqual([]);
  });

  it("two possible leads: no guess; Lost leads are left for a person", () => {
    const p = wonPlan([row({ id: "r1", client: "Maya Gill" }), row({ id: "r2", client: "Kim Lee", eventDate: "2027-08-08" })], [
      lead({ id: "a", firstName: "Maya", lastName: "Gill", eventDate: "2027-06-12" }),
      lead({ id: "b", firstName: "Maya", lastName: "Gill", eventDate: "2027-06-12" }),
      lead({ id: "c", firstName: "Kim", lastName: "Lee", eventDate: "2027-08-08", status: "lost" }),
    ]);
    expect(p.win).toEqual([]);
    expect(p.unmatched.map((u) => u.row.id)).toEqual(["r1"]);
    expect(p.lostOnList.map((l) => l.leadId)).toEqual(["c"]);
  });

  it("unwin target falls back to Quote out (Goodshuffle quote) then Contacted", () => {
    expect(unwinTarget({ priorStatus: "won", goodshuffleStatus: "signed" })).toBe("proposal_sent");
    expect(unwinTarget({ priorStatus: null, goodshuffleStatus: null })).toBe("contacted");
  });
});
