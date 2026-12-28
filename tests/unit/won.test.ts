import { describe, it, expect } from "vitest";
import { wonPlan, type WonCandidate, type OrderRowLike } from "@/lib/won";

const lead = (o: Partial<WonCandidate>): WonCandidate => ({
  id: o.id ?? "x", recordId: o.recordId ?? "LX-" + (o.id ?? "x"), firstName: null, lastName: null, partnerName: null, emailNormalized: null, phoneE164: null,
  eventDate: null, status: "contacted", goodshuffleStatus: null, wonByPerson: false, wonBySetmore: false, priorStatus: null, ...o,
});
const row = (o: Partial<OrderRowLike>): OrderRowLike => ({ id: o.id ?? "r", client: null, eventDate: "2027-06-12", venue: null, invoiceNumber: null, ...o });
const plan = (r: OrderRowLike[], l: WonCandidate[]) => wonPlan(r, l, "2026-12-28");

describe("Won: Goodshuffle Signed / Action Needed, the order list, or a person; never a Setmore meeting", () => {
  it("a booked row marks its lead Won; same date, different name doesn't", () => {
    const p = plan([row({ client: "Nina Okafor" })], [
      lead({ id: "a", firstName: "Nina", lastName: "Okafor", eventDate: "2027-06-12", status: "proposal_sent" }),
      lead({ id: "b", firstName: "Sara", lastName: "Kim", eventDate: "2027-06-12", status: "consult_held" }),
    ]);
    expect(p.win.map((w) => [w.leadId, w.from])).toEqual([["a", "proposal_sent"]]);
  });

  it("a Setmore meeting made Won goes back, dated or not", () => {
    const p = plan([], [
      lead({ id: "m1", status: "won", wonBySetmore: true }),
      lead({ id: "m2", status: "won", wonBySetmore: true, eventDate: "2027-05-01" }),
    ]);
    expect(p.setmoreWins.map((x) => x.leadId)).toEqual(["m1", "m2"]);
  });

  it("keeps Goodshuffle contracts, a person's Won and booked clients, even if Setmore touched them", () => {
    const p = plan([row({ client: "Nina Okafor" })], [
      lead({ id: "gs", status: "won", wonBySetmore: true, goodshuffleStatus: "signed" }),
      lead({ id: "an", status: "won", wonBySetmore: true, goodshuffleStatus: "action_needed" }),
      lead({ id: "pp", status: "won", wonBySetmore: true, wonByPerson: true }),
      lead({ id: "ob", status: "won", wonBySetmore: true, firstName: "Nina", lastName: "Okafor", eventDate: "2027-06-12" }),
      lead({ id: "g2", status: "won" }), // Goodshuffle-made Won: a won contract, never touched
    ]);
    expect(p.setmoreWins).toEqual([]);
  });

  it("past booked rows are left out; two possible leads: no guess; Lost is left for a person", () => {
    const p = plan([row({ id: "past", client: "Past Client", eventDate: "2026-11-01" }), row({ id: "r1", client: "Maya Gill" }), row({ id: "r2", client: "Kim Lee", eventDate: "2027-08-08" })], [
      lead({ id: "pc", firstName: "Past", lastName: "Client", eventDate: "2026-11-01" }),
      lead({ id: "a", firstName: "Maya", lastName: "Gill", eventDate: "2027-06-12" }),
      lead({ id: "b", firstName: "Maya", lastName: "Gill", eventDate: "2027-06-12" }),
      lead({ id: "c", firstName: "Kim", lastName: "Lee", eventDate: "2027-08-08", status: "lost" }),
    ]);
    expect(p.win).toEqual([]);
    expect(p.unmatched.map((u) => u.row.id)).toEqual(["r1"]);
    expect(p.lostOnList.map((l) => l.leadId)).toEqual(["c"]);
  });
});

import { wonReason } from "@/lib/won";
describe("why a lead is Won (lead header)", () => {
  const l = { goodshuffleStatus: null, sourceDetail: null, source: null };
  it("names the source", () => {
    expect(wonReason({ actorKind: "system", actorName: null, via: "goodshuffle", created: false }, { ...l, goodshuffleStatus: "action_needed" })).toBe("from Goodshuffle (Action Needed)");
    expect(wonReason({ actorKind: "system", actorName: null, via: "order_list", created: false }, l)).toBe("from the order list");
    expect(wonReason({ actorKind: "user", actorName: "Mansi", via: null, created: false }, l)).toBe("set by Mansi");
    expect(wonReason({ actorKind: "import", actorName: null, via: null, created: true }, { ...l, source: "goodshuffle", goodshuffleStatus: "signed" })).toBe("created from Goodshuffle (Signed)");
    expect(wonReason({ actorKind: "import", actorName: null, via: null, created: true }, l)).toBe("imported as Won (CSV)");
    expect(wonReason({ actorKind: "system", actorName: null, via: null, created: true }, { ...l, sourceDetail: "Setmore booking" })).toMatch(/Setmore/);
  });
});
