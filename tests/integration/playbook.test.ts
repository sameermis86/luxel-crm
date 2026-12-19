import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { withCtx, closeDb } from "@/db/client";
import { notifications, pushSubscriptions, venueNotes } from "@/db/schema";
import { createLead, updateLead } from "@/server/leads/service";
import { sendReminderEmail, type MailTransport, type OutgoingMail } from "@/server/email-reminders";
import { clientCareQueue, contactFacts, dateCheck } from "@/server/playbook";
import { newInquiryAlert, type PushSender } from "@/server/alerts";
import { quotesBoard, winLoss } from "@/server/sales-insights";
import { forecast } from "@/server/forecast";
import { saveVenueNotes, venueDetail, venueList } from "@/server/venues";
import { getSettings } from "@/server/settings";
import { addUser, freshOrg } from "../helpers";

let env: Awaited<ReturnType<typeof freshOrg>>;
const sent: OutgoingMail[] = [];
const transport: MailTransport = {
  async send(m) { sent.push(m); return { messageId: `<crm-${sent.length}@luxeldecor.com>`, raw: Buffer.from("raw") }; },
  async saveToSent() {},
};
const now = new Date();
const day = (n: number) => new Date(now.getTime() + n * 86_400_000).toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
const today = day(0);

beforeAll(async () => {
  process.env.MAILBOX_IMAP_USER = "info@luxeldecor.com";
  process.env.UNSUBSCRIBE_SECRET = "test-secret-at-least-16-chars";
  process.env.APP_URL = "https://crm.example";
  env = await freshOrg();
});
afterAll(closeDb);

const newLead = (o: Record<string, unknown>) => withCtx(env.sys, (tx) => createLead(tx, env.sys, { firstName: "Ana", lastName: "Test", eventType: "wedding", ...o } as any));

describe("client care", () => {
  it("a booked client gets a review ask after the event; a reminder to them is refused; the ask is remembered", async () => {
    const l = await newLead({ email: "ana@gmail.com", eventDate: day(-5), venueName: "Royal Ambassador" });
    const owner = env.as(env.sameer);
    await withCtx(owner, (tx) => updateLead(tx, owner, l.id, { status: "won" }));

    await expect(sendReminderEmail(env.sys, { leadId: l.id, subject: "Hi", body: "Checking in", purpose: "reminder" }, transport)).rejects.toThrow();
    let q = await withCtx(env.sys, (tx) => clientCareQueue(tx, now, today));
    expect(q.map((x) => [x.lead.id, x.step.purpose])).toEqual([[l.id, "review"]]);

    await sendReminderEmail(env.sys, { leadId: l.id, subject: "Thank you", body: "Would you leave a review?", purpose: "review" }, transport);
    expect(sent.at(-1)!.to).toBe("ana@gmail.com");
    const f = await withCtx(env.sys, (tx) => contactFacts(tx, [l.id], new Date()));
    expect(f.get(l.id)!.reviewAskedAt).toBeTruthy();
    q = await withCtx(env.sys, (tx) => clientCareQueue(tx, new Date(), today));
    expect(q).toEqual([]);
  });
});

describe("date check", () => {
  it("counts booked events and open quotes on the day and either side, not the lead itself", async () => {
    const d = day(200);
    const owner = env.as(env.sameer);
    for (let i = 0; i < 3; i++) {
      const w = await newLead({ eventDate: d });
      await withCtx(owner, (tx) => updateLead(tx, owner, w.id, { status: "won" }));
    }
    const q = await newLead({ eventDate: day(201) });
    await withCtx(env.sys, (tx) => updateLead(tx, env.sys, q.id, { status: "proposal_sent" }));
    const me = await newLead({ eventDate: d });
    const c = await withCtx(env.sys, (tx) => dateCheck(tx, d, me.id, 3));
    expect(c.sameDay.filter((x) => x.kind === "booked").length).toBe(3);
    expect(c.busy).toBe(true);
    expect(c.weekend.map((w) => [w.booked, w.quotes])).toEqual([[0, 0], [3, 0], [0, 1]]);
    expect((await withCtx(env.sys, (tx) => dateCheck(tx, day(150), null, 3))).busy).toBe(false);
  });
});

describe("new inquiry alerts", () => {
  it("push to devices, email to people without one, a bell for everyone; dead devices are removed", async () => {
    const staff = await addUser(env.orgId, "Priya", "staff", true);
    await withCtx(env.sys, (tx) =>
      tx.insert(pushSubscriptions).values([
        { orgId: env.orgId, userId: staff.id, endpoint: "https://push.example/ok", p256dh: "k", auth: "a" },
        { orgId: env.orgId, userId: staff.id, endpoint: "https://push.example/gone", p256dh: "k", auth: "a" },
      ]),
    );
    const pushes: string[] = [];
    const push: PushSender = { async send(sub, p) { pushes.push(p.title); return sub.endpoint.endsWith("gone") ? "gone" : "ok"; } };
    const before = sent.length;
    const l = await newLead({ firstName: "Mira", eventDate: day(90) });
    const r = await newInquiryAlert(env.orgId, l.id, { push, mail: transport });
    expect(r.pushed).toBe(1);
    expect(pushes).toEqual(["New inquiry: Mira Test", "New inquiry: Mira Test"]);
    expect(r.emailed).toBe(r.recipients! - 1);
    expect(sent.slice(before).every((m) => !m.to.includes("priya"))).toBe(true);
    expect(sent.at(-1)!.text).toContain(`/leads/${l.id}?msg=first_reply`);
    const subs = await withCtx(env.sys, (tx) => tx.select().from(pushSubscriptions));
    expect(subs.map((s) => s.endpoint)).toEqual(["https://push.example/ok"]);
    const bells = await withCtx(env.sys, (tx) => tx.select().from(notifications).where(eq(notifications.leadId, l.id)));
    expect(bells.length).toBe(r.recipients);
  });

  it("a reservation request is labelled and emailed to everyone alerted, even people a push reached", async () => {
    const pushes: string[] = [];
    const push: PushSender = { async send(_sub, p) { pushes.push(p.title); return "ok"; } };
    const before = sent.length;
    const l = await newLead({ firstName: "Rae", eventDate: day(200) });
    const r = await newInquiryAlert(env.orgId, l.id, { push, mail: transport }, { priority: "reservation", message: "RESERVATION REQUEST: wants to reserve and book a consultation." });
    expect(pushes.every((t) => t === "Reservation request: Rae Test")).toBe(true);
    expect(r.emailed).toBe(r.recipients);
    const mails = sent.slice(before);
    expect(mails.length).toBe(r.recipients);
    expect(mails[0].subject).toMatch(/^Reservation request: Rae Test/);
    expect(mails[0].text).toContain("Reserve my date");
    expect(mails[0].text).toContain("RESERVATION REQUEST");
  });

  it("a rental-store inquiry is labelled and emailed to everyone alerted", async () => {
    const pushes: string[] = [];
    const push: PushSender = { async send(_sub, p) { pushes.push(p.title); return "ok"; } };
    const before = sent.length;
    const l = await newLead({ firstName: "Lou", eventDate: day(210) });
    const r = await newInquiryAlert(env.orgId, l.id, { push, mail: transport }, { priority: "rental", message: "RENTAL INQUIRY from the website store.\nSelected: 2 × Arch" });
    expect(pushes.every((t) => t === "Rental inquiry: Lou Test")).toBe(true);
    expect(r.emailed).toBe(r.recipients);
    const mails = sent.slice(before);
    expect(mails[0].subject).toMatch(/^Rental inquiry: Lou Test/);
    expect(mails[0].text).toContain("rental items from the website store");
    expect(mails[0].text).toContain("2 × Arch");
  });

  it("never throws", async () => {
    const push: PushSender = { async send() { throw new Error("boom"); } };
    const l = await newLead({ firstName: "Zed" });
    await expect(newInquiryAlert(env.orgId, l.id, { push, mail: null })).resolves.toMatchObject({ pushed: 0 });
  });
});

describe("quotes, win/loss, forecast, venues", () => {
  it("open quotes show up with their follow-up step; win/loss and forecast count them", async () => {
    const q = await newLead({ eventDate: day(120), venueName: "The Royal Ambassador Banquet Hall" });
    await withCtx(env.sys, (tx) => updateLead(tx, env.sys, q.id, { status: "proposal_sent" }, { now: new Date(now.getTime() - 3 * 86_400_000) }));
    const board = await withCtx(env.sys, (tx) => quotesBoard(tx, now));
    expect(board.list.find((r) => r.id === q.id)).toMatchObject({ step: 1 });

    const wl = await withCtx(env.sys, (tx) => winLoss(tx, new Date(now.getTime() - 86_400_000), new Date(now.getTime() + 86_400_000)));
    expect(wl).toBeTruthy();
    const s = await withCtx(env.sys, (tx) => getSettings(tx, env.orgId));
    const fc = await withCtx(env.sys, (tx) => forecast(tx, now, today, s.forecast));
    expect(fc.months.length).toBe(12);
  });

  it("venues group spellings; notes are saved and audited", async () => {
    const list = await withCtx(env.sys, (tx) => venueList(tx, today));
    const ra = list.find((v) => v.key === "royal ambassador")!;
    expect(ra.inquiries).toBe(2);
    const owner = env.as(env.sameer);
    await withCtx(owner, (tx) => saveVenueNotes(tx, owner, { key: "royal ambassador", name: "Royal Ambassador", address: null, contact: "Events desk", loadIn: "Dock B after 2pm", notes: null }));
    const d = await withCtx(owner, (tx) => venueDetail(tx, "royal ambassador"));
    expect(d!.note).toMatchObject({ loadIn: "Dock B after 2pm" });
    expect(d!.leads.length).toBe(2);
    const rows = await withCtx(env.sys, (tx) => tx.select().from(venueNotes));
    expect(rows.length).toBe(1);
  });
});
