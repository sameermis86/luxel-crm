import { describe, it, expect } from "vitest";
import { wonPlan, type WonCandidate, type OrderRowLike } from "@/lib/won";

const lead = (o: Partial<WonCandidate>): WonCandidate => ({
  id: o.id ?? "x", recordId: o.recordId ?? "LX-" + (o.id ?? "x"), firstName: null, lastName: null, partnerName: null, emailNormalized: null, phoneE164: null,
  eventDate: null, status: "contacted", goodshuffleStatus: null, wonByPerson: false, wonBySetmore: false, priorStatus: null, ...o,
});
const row = (o: Partial<OrderRowLike>): OrderRowLike => ({ id: o.id ?? "r", client: null, eventDate: "2027-06-12", venue: null, invoiceNumber: null, ...o });
const plan = (r: OrderRowLike[], l: WonCandidate[]) => wonPlan(r, l, "2026-12-28");

describe("Won: the order list file or a person; nothing else", () => {
  it("a booked row marks its lead Won; same date, different name doesn't", () => {
    const p = plan([row({ client: "Nina Okafor" })], [
      lead({ id: "a", firstName: "Nina", lastName: "Okafor", eventDate: "2027-06-12", status: "proposal_sent" }),
      lead({ id: "b", firstName: "Sara", lastName: "Kim", eventDate: "2027-06-12", status: "consult_held" }),
    ]);
    expect(p.win.map((w) => [w.leadId, w.from])).toEqual([["a", "proposal_sent"]]);
  });

  it("sync-made Wons not on the list go back: Setmore at any date, Goodshuffle for upcoming events", () => {
    const p = plan([], [
      lead({ id: "m1", status: "won", wonBySetmore: true }),
      lead({ id: "m2", status: "won", wonBySetmore: true, eventDate: "2026-05-01" }),
      lead({ id: "gs", status: "won", goodshuffleStatus: "signed", eventDate: "2027-05-01" }), // calendar Signed, not on the list
      lead({ id: "old", status: "won", goodshuffleStatus: "signed", eventDate: "2026-05-01" }), // past: left alone
    ]);
    expect(p.syncWins.map((x) => [x.leadId, x.bySetmore])).toEqual([["m1", true], ["m2", true], ["gs", false]]);
  });

  it("keeps a person's Won and booked clients", () => {
    const p = plan([row({ client: "Nina Okafor" })], [
      lead({ id: "pp", status: "won", wonBySetmore: true, wonByPerson: true, eventDate: "2027-05-01" }),
      lead({ id: "ob", status: "won", firstName: "Nina", lastName: "Okafor", eventDate: "2027-06-12" }),
    ]);
    expect(p.syncWins).toEqual([]);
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
    expect(wonReason({ actorKind: "system", actorName: null, via: "goodshuffle", created: false, match: "Same event date and name", title: "Wedding - Smith" }, { ...l, goodshuffleStatus: "signed" })).toBe("from Goodshuffle (Signed) · “Wedding - Smith” · matched by event date and name only");
    expect(wonReason({ actorKind: "system", actorName: null, via: "order_list", created: false }, l)).toBe("from the order list");
    expect(wonReason({ actorKind: "user", actorName: "Mansi", via: null, created: false }, l)).toBe("set by Mansi");
    expect(wonReason({ actorKind: "import", actorName: null, via: null, created: true }, { ...l, source: "goodshuffle", goodshuffleStatus: "signed" })).toBe("created from Goodshuffle (Signed)");
    expect(wonReason({ actorKind: "import", actorName: null, via: null, created: true }, l)).toBe("imported as Won (CSV)");
    expect(wonReason({ actorKind: "system", actorName: null, via: null, created: true }, { ...l, sourceDetail: "Setmore booking" })).toMatch(/Setmore/);
  });
});

import { matchOrderRow } from "@/lib/won";
describe("order list rows to leads", () => {
  const L = (id: string, firstName: string, lastName: string | null, partnerName: string | null = null) => ({ id, firstName, lastName, partnerName, emailNormalized: null, phoneE164: null, eventDate: "2027-06-12" });
  const r = (client: string) => ({ id: "r", client, eventDate: "2027-06-12", venue: null, invoiceNumber: null });
  it("a first name alone matches when it's the only lead that day with it", () => {
    expect(matchOrderRow(r("Jessica"), [L("a", "Jessica", "Fernandes"), L("b", "Maria", "Costa")]).leadId).toBe("a");
    expect(matchOrderRow(r("Daniel"), [L("a", "Jessica", "Fernandes", "Daniel")]).leadId).toBe("a"); // the partner
  });
  it("the last name anywhere in the row matches; two fits or none = no guess", () => {
    expect(matchOrderRow(r("Nina & Tom Okafor"), [L("a", "Nina", "Okafor")]).leadId).toBe("a");
    expect(matchOrderRow(r("Jessica"), [L("a", "Jessica", "Fernandes"), L("b", "Jessica", "Lee")]).leadId).toBeNull();
    expect(matchOrderRow(r("Jessica Moretti"), [L("a", "Jessica", "Fernandes")]).leadId).toBeNull();
  });
});

import { likelyRow, wordAlike } from "@/lib/won";
describe("likely spelling matches (person confirms)", () => {
  it("word likeness: nicknames and typos", () => {
    expect(wordAlike("jess", "jessica")).toBe(0.85);
    expect(wordAlike("feijo", "feio")).toBe(0.85);
    expect(wordAlike("fernandes", "fernandez")).toBe(0.85);
    expect(wordAlike("ana", "anna")).toBe(0); // too short to call a typo
    expect(wordAlike("costa", "smith")).toBe(0);
  });
  const lead = { firstName: "Jessica", lastName: "Fernandes", partnerName: "Daniel", eventDate: "2027-06-12" };
  it("finds a close spelling within 2 days; ignores a far date or a different name", () => {
    expect(likelyRow(lead, [{ client: "Jessica Fernandez", eventDate: "2027-06-13" }])?.client).toBe("Jessica Fernandez");
    expect(likelyRow(lead, [{ client: "Jess", eventDate: "2027-06-12" }])?.client).toBe("Jess");
    expect(likelyRow(lead, [{ client: "Jessica Fernandez", eventDate: "2027-06-20" }])).toBeNull();
    expect(likelyRow(lead, [{ client: "Maria Costa", eventDate: "2027-06-12" }])).toBeNull();
  });
  it("two equally likely rows: no guess", () => {
    expect(likelyRow(lead, [{ client: "Jess", eventDate: "2027-06-12" }, { client: "Jessi", eventDate: "2027-06-12" }])).toBeNull();
  });
});
