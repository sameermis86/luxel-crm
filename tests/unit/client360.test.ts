import { describe, it, expect } from "vitest";
import { clientFigures, clientTimeline, type ClientSources } from "@/lib/client360";

const base: ClientSources = {
  leadEvents: [
    { id: "1", at: "2026-10-01T14:00:00.000Z", type: "created", field: null, title: "Lead created", recordId: "LX-1", leadId: "a" },
    { id: "2", at: "2026-10-02T14:00:00.000Z", type: "email_logged", field: null, title: "Email sent", recordId: "LX-1", leadId: "a" },
    { id: "3", at: "2026-10-03T14:00:00.000Z", type: "field_changed", field: "emailNormalized", title: "x", recordId: "LX-1", leadId: "a" },
    { id: "4", at: "2026-10-04T14:00:00.000Z", type: "field_changed", field: "eventDate", title: "Event date", recordId: "LX-1", leadId: "a" },
    { id: "5", at: "2026-10-05T14:00:00.000Z", type: "follow_up_set", field: null, title: "Follow-up set", recordId: "LX-1", leadId: "a" },
  ],
};

describe("client 360 timeline", () => {
  it("keeps conversations and stage moves, drops bookkeeping field changes, newest first", () => {
    const { past, upcoming } = clientTimeline(base, "2026-12-28");
    expect(upcoming).toEqual([]);
    expect(past.map((x) => [x.id, x.kind])).toEqual([["ev:4", "stage"], ["ev:2", "conversation"], ["ev:1", "stage"]]);
    expect(past[0].source).toBe("Inquiry LX-1");
  });

  it("puts the event day, florist pieces and an open balance under coming up, soonest first", () => {
    const s: ClientSources = {
      ...base,
      contract: { project: "1234", status: "Signed", total: 12000, paid: 3000, balance: 9000, createdAt: "2026-11-01T15:00:00.000Z", eventDate: "2027-06-12" },
      invoices: [
        { id: "i1", number: "101", status: "PAID", invoiceDate: "2026-11-02", dueDate: "2026-11-09", total: 3000, amountDue: 0 },
        { id: "i2", number: "102", status: "UNPAID", invoiceDate: "2026-12-01", dueDate: "2027-05-29", total: 9000, amountDue: 9000 },
        { id: "i3", number: "103", status: "DRAFT", invoiceDate: "2026-12-02", dueDate: null, total: 1, amountDue: 1 },
      ],
      opsEvent: { id: "o", eventDate: "2027-06-12", venue: "Chateau", timeText: "4 pm", gone: false, href: "/ops/events/o" },
      floral: { pieces: 14, eventId: "o", href: "/floral/week?start=2027-06-07" },
    };
    const { past, upcoming } = clientTimeline(s, "2026-12-28");
    expect(upcoming.map((x) => x.id)).toEqual(["wv-due:i2", "ops:o", "fl:o"]);
    expect(upcoming[0].at).toBe("2027-05-29");
    expect(past.find((x) => x.id === "wv:i1")!.tone).toBe("em");
    expect(past.some((x) => x.id === "wv:i3")).toBe(false); // drafts never show
    expect(past.some((x) => x.id.startsWith("gs:"))).toBe(false); // no signing date in the export: not dated on the timeline
  });

  it("an overdue invoice is flagged; a removed event doesn't show", () => {
    const s: ClientSources = { leadEvents: [], invoices: [{ id: "i", number: "9", status: "OVERDUE", invoiceDate: "2026-11-01", dueDate: "2026-12-01", total: 500, amountDue: 500 }], opsEvent: { id: "o", eventDate: "2027-01-10", venue: null, timeText: null, gone: true } };
    const { past, upcoming } = clientTimeline(s, "2026-12-28");
    expect(past[0].tone).toBe("warn");
    expect(upcoming).toEqual([]);
  });

  it("figures prefer Goodshuffle, then Wave, then the order list", () => {
    expect(clientFigures({ leadEvents: [], contract: { project: "1", status: null, total: 100, paid: 40, balance: null, createdAt: "", eventDate: null } })).toMatchObject({ contract: 100, owing: 60, source: "Goodshuffle" });
    expect(clientFigures({ leadEvents: [], invoices: [{ id: "a", number: null, status: "PARTIAL", invoiceDate: null, dueDate: null, total: 200, amountDue: 50 }] })).toMatchObject({ contract: 200, paid: 150, owing: 50, source: "Wave" });
    expect(clientFigures({ leadEvents: [], booking: { bookedOn: null, eventDate: "2027-01-01", total: 300, deposit: 100, balance: 200, status: null } })).toMatchObject({ contract: 300, owing: 200, source: "Order list" });
    expect(clientFigures({ leadEvents: [] }).contract).toBeNull();
  });
});
