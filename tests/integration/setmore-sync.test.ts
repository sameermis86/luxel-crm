import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { withCtx, closeDb } from "@/db/client";
import { appointments, integrationTokens, leads } from "@/db/schema";
import { createLead } from "@/server/leads/service";
import { runSetmoreSync, getSetmoreState, setmoreRestClient, planConsultStatuses, applyConsultStatuses, applyBookings, undoBookingWins, markPlanner, dbTokenStore, type SetmoreClient } from "@/server/integrations/setmore";
import { leadEvents, followUps } from "@/db/schema";
import { and, isNull } from "drizzle-orm";
import { listLeads } from "@/server/leads/queries";
import { getSettings } from "@/server/settings";
import { leadsHref, parseLeadFilter, parseListParams } from "@/lib/lead-filters";
import { freshOrg } from "../helpers";

let env: Awaited<ReturnType<typeof freshOrg>>;
const NOW = new Date("2026-11-24T15:00:00Z");
let rossi: string;
let customerCalls = 0;

const client: SetmoreClient = {
  staff: async () => [{ id: "p1", first_name: "Mansi" }],
  services: async () => [{ id: "s1", name: "Wedding consultation" }],
  bookings: async (_staff, startAt, endAt) =>
    [
      { id: "b-up", type: "APPOINTMENT", consumer_ids: ["c1"], service_id: "s1", provider_id: "p1", start_at: "2026-12-01T15:00:00Z", status: "CONFIRMED" },
      { id: "b-past", type: "APPOINTMENT", consumer_ids: ["c2"], service_id: "s1", provider_id: "p1", start_at: "2026-11-20T15:00:00Z", status: "CONFIRMED" },
      { id: "b-cxl", type: "APPOINTMENT", consumer_ids: ["c1"], service_id: "s1", provider_id: "p1", start_at: "2026-12-05T15:00:00Z", status: "CANCELLED" },
      { id: "b-evt", type: "EVENT", provider_id: "p1", start_at: "2026-12-02T15:00:00Z" },
    ].filter((b) => b.start_at >= startAt && b.start_at < endAt),
  customer: async (id) => {
    customerCalls++;
    return id === "c1"
      ? { id, first_name: "Sofia", last_name: "Rossi", email_addresses: [{ value: "sofia@example.com", primary: true }] }
      : { id, first_name: "New", last_name: "Person", phone_numbers: [{ value: "416-555-0111" }] };
  },
};

beforeAll(async () => {
  env = await freshOrg();
  rossi = (await withCtx(env.sys, (tx) => createLead(tx, env.sys, { firstName: "Sofia", lastName: "Rossi", email: "sofia@example.com", eventType: "wedding" }))).id;
});
afterAll(closeDb);

describe("Setmore sync", () => {
  it("stores appointments, links them to leads by email/phone, and leaves lead statuses alone", async () => {
    const s = await runSetmoreSync(env.orgId, client, { now: NOW });
    expect(s).toMatchObject({ fetched: 3, upcoming: 1, matched: 2, unmatched: 1, lastError: null });
    const rows = await withCtx(env.sys, (tx) => tx.select().from(appointments).orderBy(appointments.startsAt));
    expect(rows.map((r) => [r.externalId, r.status, r.leadId === rossi])).toEqual([
      ["b-past", "confirmed", false],
      ["b-up", "confirmed", true],
      ["b-cxl", "cancelled", true],
    ]);
    expect(rows[0].serviceName).toBe("Wedding consultation");
    const [l] = await withCtx(env.sys, (tx) => tx.select().from(leads).where(eq(leads.id, rossi)));
    expect(l.status).toBe("new");
    expect((await getSetmoreState(env.orgId)).fetched).toBe(3);
  });

  it("is idempotent and reuses stored customers instead of fetching them again", async () => {
    const before = customerCalls;
    await runSetmoreSync(env.orgId, client, { now: NOW });
    expect(customerCalls).toBe(before);
    const rows = await withCtx(env.sys, (tx) => tx.select().from(appointments));
    expect(rows.length).toBe(3);
  });

  it("the leads list shows the next consultation, and the 'consultation booked' filter finds it", async () => {
    const settings = await withCtx(env.sys, (tx) => getSettings(tx, env.orgId));
    const wc = { now: NOW, userId: null, settings };
    const href = leadsHref({ consult: "upcoming" });
    const sp = new URLSearchParams(href.split("?")[1]);
    const { rows, total } = await withCtx(env.sys, (tx) => listLeads(tx, parseLeadFilter(sp), wc, parseListParams(sp)));
    expect(total).toBe(1);
    expect(rows[0].id).toBe(rossi);
    expect(rows[0].nextConsultAt).toBeTruthy();
  });

  it("previews forward-only moves from bookings, and applies them through updateLead", async () => {
    // link the past booking to a second lead that is already further along: it must be left alone
    const ahead = (await withCtx(env.sys, (tx) => createLead(tx, env.sys, { firstName: "Ahead", lastName: "Lead", email: "ahead@example.com", status: "proposal_sent" }))).id;
    await withCtx(env.sys, (tx) => tx.update(appointments).set({ leadId: ahead }).where(eq(appointments.externalId, "b-past")));
    const plan = await withCtx(env.sys, (tx) => planConsultStatuses(tx, NOW));
    expect(plan.map((c) => [c.leadId === rossi, c.from, c.to])).toEqual([[true, "new", "consult_scheduled"]]);

    const r = await applyConsultStatuses(env.sys, NOW);
    expect(r).toMatchObject({ planned: 1, applied: 1, errors: [] });
    const [l] = await withCtx(env.sys, (tx) => tx.select().from(leads).where(eq(leads.id, rossi)));
    expect(l.status).toBe("consult_scheduled");
    const evs = await withCtx(env.sys, (tx) => tx.select().from(leadEvents).where(eq(leadEvents.leadId, rossi)));
    expect(evs.some((e) => e.field === "status" && (e.payload as { via?: string })?.via === "setmore")).toBe(true);
    expect(await withCtx(env.sys, (tx) => planConsultStatuses(tx, NOW))).toEqual([]); // nothing left to do
  });

  it("links bookings by unique name, creates leads for new people by booking type, and moves stale follow-ups to the meeting", async () => {
    const appt = (externalId: string, customerName: string, email: string, serviceName: string, startsAt: string, status = "confirmed") => ({
      orgId: env.orgId, source: "setmore", externalId, customerName, email, emailNormalized: email, phoneE164: "+1416555" + String(1000 + externalId.length * 7 + externalId.charCodeAt(externalId.length - 1)).slice(-4), serviceName, startsAt: new Date(startsAt), status,
    });
    await withCtx(env.sys, (tx) =>
      tx.insert(appointments).values([
        appt("n1", "Sofia Rossi", "sofia.other@example.com", "Quote Review Call", "2026-12-03T15:00:00Z"), // same person, other email
        appt("n2", "Grace Kim", "grace@example.com", "Review Meeting at the Luxel Studio - Existing Booking", "2026-11-18T15:00:00Z"),
        appt("n3", "Grace Kim", "grace@example.com", "In-Person Consultation - New Booking", "2026-12-04T15:00:00Z"),
        appt("n4", "Leo Park", "leo@example.com", "Phone Consultation - New Booking", "2026-11-19T15:00:00Z"),
        appt("n5", "Cancelled Only", "cx@example.com", "Phone Consultation - New Booking", "2026-11-21T15:00:00Z", "cancelled"),
      ]),
    );
    const r = await applyBookings(env.sys, NOW);
    // Leo's only meeting is already past: calendar history, not a lead (owner, 2026-12-29)
    expect(r).toMatchObject({ linkedByName: 1, created: 1, skippedHistory: 1, errors: [] });

    const rows = await withCtx(env.sys, (tx) => tx.select().from(appointments));
    const by = (id: string) => rows.find((x) => x.externalId === id)!;
    expect(by("n1").leadId).toBe(rossi);
    expect(by("n2").leadId).toBeTruthy();
    expect(by("n3").leadId).toBe(by("n2").leadId); // one lead per person
    expect(by("n5").leadId).toBeNull();
    const all = await withCtx(env.sys, (tx) => tx.select().from(leads));
    const grace = all.find((l) => l.id === by("n2").leadId)!;
    expect(by("n4").leadId).toBeNull();
    expect(grace.status).toBe("proposal_sent"); // existing booking: never Won from a booking
    expect(grace.createdAt.toISOString()).toBe("2026-11-18T15:00:00.000Z"); // dated at the first booking
    expect(all.some((l) => l.email === "cx@example.com")).toBe(false);

    // Rossi has a meeting ahead and no follow-up: the meeting becomes the next follow-up
    const fus = await withCtx(env.sys, (tx) => tx.select().from(followUps).where(and(eq(followUps.leadId, rossi), isNull(followUps.doneAt))));
    expect(fus.map((f) => f.dueAt.toISOString())).toEqual(["2026-12-01T15:00:00.000Z"]);

    // idempotent
    expect(await applyBookings(env.sys, NOW)).toMatchObject({ linkedByName: 0, created: 0, statusesApplied: 0, followUpsMoved: 0 });
  });

  it("undoes wins the booking sync made, through updateLead; owners only by hand", async () => {
    const won = (await withCtx(env.sys, (tx) => createLead(tx, env.sys, { firstName: "Was", lastName: "Won", email: "waswon@example.com", status: "won", sourceDetail: "Setmore booking" }))).id;
    const keep = (await withCtx(env.sys, (tx) => createLead(tx, env.sys, { firstName: "Signed", lastName: "Gs", email: "gs@example.com", status: "won", sourceDetail: "Setmore booking" }))).id;
    const { updateLead } = await import("@/server/leads/service");
    await withCtx(env.sys, (tx) => updateLead(tx, env.sys, keep, { goodshuffleStatus: "signed" }));
    await withCtx(env.sys, (tx) =>
      tx.insert(appointments).values({ orgId: env.orgId, source: "setmore", externalId: "w1", leadId: won, customerName: "Was Won", serviceName: "Review Meeting - Existing Booking", startsAt: new Date("2026-11-10T15:00:00Z"), status: "confirmed" }),
    );
    const r = await undoBookingWins(env.sys, NOW);
    expect(r.moved.map((m) => m.to)).toEqual(["proposal_sent"]);
    const after = await withCtx(env.sys, (tx) => tx.select().from(leads));
    expect(after.find((l) => l.id === won)!.status).toBe("proposal_sent");
    expect(after.find((l) => l.id === won)!.wonAt).toBeNull();
    expect(after.find((l) => l.id === keep)!.status).toBe("won");
    expect((await undoBookingWins(env.sys, NOW)).moved).toEqual([]); // idempotent

    // by hand: an owner can undo a win, a non-owner can't
    const staffLike = { ...env.as(env.mansi), role: "staff" as const };
    await expect(withCtx(staffLike, (tx) => updateLead(tx, staffLike, keep, { status: "proposal_sent" }))).rejects.toThrow(/Only an owner/);
    const owner = { ...env.as(env.sameer), role: "owner" as const };
    await withCtx(owner, (tx) => updateLead(tx, owner, keep, { status: "proposal_sent" }));
  });

  it("planners: their bookings make no lead and no follow-up; marking one archives the lead and closes its follow-ups", async () => {
    await withCtx(env.sys, (tx) =>
      tx.insert(appointments).values([
        { orgId: env.orgId, source: "setmore", externalId: "p1", customerName: "Kate Planner", email: "kate@plannerco.ca", emailNormalized: "kate@plannerco.ca", phoneE164: "+14165550901", serviceName: "Phone Consultation - New Booking", startsAt: new Date("2026-11-26T15:00:00Z"), status: "confirmed" },
        { orgId: env.orgId, source: "setmore", externalId: "p2", customerName: "Tom Planner", email: "tom@plannerco.ca", emailNormalized: "tom@plannerco.ca", phoneE164: "+14165550902", serviceName: "Phone Consultation - New Booking", startsAt: new Date("2026-12-08T15:00:00Z"), status: "confirmed" },
      ]),
    );
    // the sync already made a lead for Kate before anyone marked her
    await applyBookings(env.sys, NOW);
    const kate = (await withCtx(env.sys, (tx) => tx.select().from(leads).where(eq(leads.emailNormalized, "kate@plannerco.ca"))))[0];
    expect(kate.status).toBe("consult_scheduled");
    await withCtx(env.sys, async (tx) => {
      const { setFollowUp } = await import("@/server/leads/service");
      await setFollowUp(tx, env.sys, kate.id, { dueAt: new Date("2026-11-23T15:00:00Z") }, NOW);
    });

    // marking the company archives every lead the sync made for it (Kate and Tom) and closes follow-ups
    const owner = { ...env.as(env.sameer), role: "owner" as const };
    const r = await markPlanner(owner, { email: "kate@plannerco.ca", scope: "domain", leadId: kate.id }, NOW);
    expect(r).toEqual({ entry: "@plannerco.ca", archived: 2 });
    const after = await withCtx(env.sys, (tx) => tx.select().from(leads).where(eq(leads.sourceDetail, "Setmore booking")));
    expect(after.filter((l) => l.email?.endsWith("@plannerco.ca")).every((l) => l.archivedAt)).toBe(true);
    const open = await withCtx(env.sys, (tx) => tx.select().from(followUps).where(and(eq(followUps.leadId, kate.id), isNull(followUps.doneAt))));
    expect(open).toEqual([]);
    const settings = await withCtx(env.sys, (tx) => getSettings(tx, env.orgId));
    expect(settings.setmore.excludeContacts).toEqual(["@plannerco.ca"]);
    expect(settings.followUps.digestHour).toBe(8); // the rest of the settings untouched

    // a new booking from that company makes nothing
    await withCtx(env.sys, (tx) =>
      tx.insert(appointments).values({ orgId: env.orgId, source: "setmore", externalId: "p3", customerName: "Ana Planner", email: "ana@plannerco.ca", emailNormalized: "ana@plannerco.ca", serviceName: "Phone Consultation - New Booking", startsAt: new Date("2026-12-09T15:00:00Z"), status: "confirmed" }),
    );
    expect(await applyBookings(env.sys, NOW)).toMatchObject({ created: 0, linkedByName: 0, followUpsMoved: 0 });
    expect((await withCtx(env.sys, (tx) => tx.select().from(appointments).where(eq(appointments.externalId, "p3"))))[0].leadId).toBeNull();
    // public email domains can't be marked as a company
    await expect(markPlanner(owner, { email: "someone@gmail.com", scope: "domain" }, NOW)).rejects.toThrow(/public email provider/);
  });

  it("records a failure (e.g. bad token) without throwing away the last good numbers", async () => {
    const bad = setmoreRestClient("nope", (async () => new Response("{}", { status: 401 })) as unknown as typeof fetch);
    await expect(runSetmoreSync(env.orgId, bad, { now: NOW })).rejects.toThrow(/token exchange failed \(401\)/);
    const st = await getSetmoreState(env.orgId);
    expect(st.lastError).toMatch(/401/);
    expect(st.fetched).toBe(3);
  });

  it("says what to do when Setmore rejects the saved refresh token", async () => {
    const revoked = setmoreRestClient(
      "old",
      (async () => new Response(JSON.stringify({ response: false, error: "invalid_refresh_token" }), { status: 400 })) as unknown as typeof fetch,
    );
    await expect(runSetmoreSync(env.orgId, revoked, { now: NOW })).rejects.toThrow(/\(400\): Setmore no longer accepts the saved API token/);
    expect((await getSetmoreState(env.orgId)).lastError).toMatch(/replace SETMORE_REFRESH_TOKEN in Vercel/);
  });

  describe("access token reuse (Setmore: one token until it expires, not one per run)", () => {
    // a fake Setmore: counts token exchanges; only the newest access token is accepted, like the real API
    const fakeSetmore = () => {
      let n = 0;
      let current = "";
      const calls = { exchanges: 0, api: 0 };
      const fetcher = (async (url: string, init?: RequestInit) => {
        if (String(url).includes("/o/oauth2/token")) {
          calls.exchanges++;
          current = `tok${++n}`;
          return new Response(JSON.stringify({ data: { token: { access_token: current, expires_in: 7199, token_type: "BEARER" } } }), { status: 200 });
        }
        calls.api++;
        const auth = (init?.headers as Record<string, string>)?.Authorization;
        if (auth !== `Bearer ${current}`) return new Response("{}", { status: 401 });
        return new Response(JSON.stringify({ data: [{ id: "s1", name: "Staff" }] }), { status: 200 });
      }) as unknown as typeof fetch;
      return { fetcher, calls, mint: () => { current = `tok${++n}`; } };
    };
    const at = (iso: string) => () => new Date(iso);

    it("reuses the stored token across runs and renews it only near expiry", async () => {
      await withCtx(env.sys, (tx) => tx.delete(integrationTokens));
      const sm = fakeSetmore();
      const store = dbTokenStore(env.orgId, "test_access");
      await setmoreRestClient("r", sm.fetcher, store, at("2027-01-05T15:00:00Z")).staff();
      await setmoreRestClient("r", sm.fetcher, store, at("2027-01-05T15:15:00Z")).staff();
      await setmoreRestClient("r", sm.fetcher, store, at("2027-01-05T16:30:00Z")).staff();
      expect(sm.calls.exchanges).toBe(1); // three runs within the 2 hours: one token
      await setmoreRestClient("r", sm.fetcher, store, at("2027-01-05T16:55:00Z")).staff(); // < 10 min left
      expect(sm.calls.exchanges).toBe(2);
      const row = await store.get();
      expect(row?.token).toBe("tok2");
      expect(row!.expiresAt.toISOString()).toBe("2027-01-05T18:54:59.000Z");
    });

    it("a refused token (another run minted a newer one) is replaced once and the call retried", async () => {
      const sm = fakeSetmore();
      const store = dbTokenStore(env.orgId, "test_access2");
      const clock = at("2027-01-05T15:00:00Z");
      await setmoreRestClient("r", sm.fetcher, store, clock).staff();
      sm.mint(); // someone else invalidated our token
      const staff = await setmoreRestClient("r", sm.fetcher, store, clock).staff();
      expect(staff).toHaveLength(1);
      expect(sm.calls.exchanges).toBe(2);
    });

    it("signed-in people (even owners) can't read cached tokens", async () => {
      const owner = { ...env.as(env.sameer), role: "owner" as const };
      const rows = await withCtx(owner, (tx) => tx.select().from(integrationTokens));
      expect(rows).toHaveLength(0);
      expect((await withCtx(env.sys, (tx) => tx.select().from(integrationTokens))).length).toBeGreaterThan(0);
    });
  });

  it("a booking without a name, email and phone makes no lead; old incomplete Setmore leads are archived unless worked on", async () => {
    const { archiveIncompleteSetmoreLeads } = await import("@/server/integrations/setmore");
    await withCtx(env.sys, (tx) =>
      tx.insert(appointments).values([
        { orgId: env.orgId, source: "setmore", externalId: "x1", customerName: "Blocked", serviceName: "Phone Consultation - New Booking", startsAt: new Date("2026-12-20T15:00:00Z"), status: "confirmed" },
        { orgId: env.orgId, source: "setmore", externalId: "x2", customerName: "Only Email", email: "only@example.com", emailNormalized: "only@example.com", serviceName: "Phone Consultation - New Booking", startsAt: new Date("2026-12-21T15:00:00Z"), status: "confirmed" },
      ]),
    );
    const r = await applyBookings(env.sys, NOW);
    expect(r.created).toBe(0);
    expect(r.skippedIncomplete).toBe(2);
    // leads the old rule made from incomplete entries
    const mk = (firstName: string, email: string | null) => withCtx(env.sys, (tx) => createLead(tx, env.sys, { firstName, email, eventType: "wedding", sourceDetail: "Setmore booking" } as never));
    const junk = await mk("Lunch", null);
    const worked = await mk("Real Person", "real@example.com");
    const me = env.as(env.sameer);
    const { addNote } = await import("@/server/leads/service");
    await withCtx(me, (tx) => addNote(tx, me, worked.id, "Called, wants a quote"));
    const c = await archiveIncompleteSetmoreLeads(env.sys, NOW);
    expect(c.archived).toBeGreaterThanOrEqual(1);
    const [j] = await withCtx(env.sys, (tx) => tx.select().from(leads).where(eq(leads.id, junk.id)));
    const [w] = await withCtx(env.sys, (tx) => tx.select().from(leads).where(eq(leads.id, worked.id)));
    expect(j.archivedAt).toBeTruthy(); // archived, never deleted
    expect(w.archivedAt).toBeNull(); // a person worked on it: kept
    expect(c.kept).toContain(w.recordId);
    expect((await archiveIncompleteSetmoreLeads(env.sys, NOW)).archived).toBe(0); // idempotent
  });

  it("one-time history clean-up: archives Setmore leads with no upcoming booking that nobody worked on", async () => {
    const { archiveSetmoreHistoryLeads } = await import("@/server/integrations/setmore");
    const mk = (firstName: string, email: string, extra: Record<string, unknown> = {}) =>
      withCtx(env.sys, (tx) => createLead(tx, env.sys, { firstName, lastName: "Hist", email, phone: "416-555-0199", eventType: "wedding", sourceDetail: "Setmore booking", ...extra } as never));
    const past = await mk("Past", "past.hist@example.com");
    const ahead = await mk("Ahead", "ahead.hist@example.com");
    const touched = await mk("Touched", "touched.hist@example.com");
    await withCtx(env.sys, (tx) => tx.insert(appointments).values([
      { orgId: env.orgId, source: "setmore", externalId: "h1", leadId: past.id, customerName: "Past Hist", serviceName: "Phone Consultation - New Booking", startsAt: new Date("2026-10-01T15:00:00Z"), status: "confirmed" },
      { orgId: env.orgId, source: "setmore", externalId: "h2", leadId: ahead.id, customerName: "Ahead Hist", serviceName: "Phone Consultation - New Booking", startsAt: new Date("2026-12-15T15:00:00Z"), status: "confirmed" },
    ]));
    const me = env.as(env.sameer);
    const { addNote } = await import("@/server/leads/service");
    await withCtx(me, (tx) => addNote(tx, me, touched.id, "Spoke with them"));
    const r = await archiveSetmoreHistoryLeads(env.sys, NOW);
    const get = async (id: string) => (await withCtx(env.sys, (tx) => tx.select().from(leads).where(eq(leads.id, id))))[0];
    expect((await get(past.id)).archivedAt).toBeTruthy();
    expect((await get(ahead.id)).archivedAt).toBeNull(); // upcoming meeting: a live inquiry
    expect((await get(touched.id)).archivedAt).toBeNull(); // someone contacted them (a note)
    expect(r.recordIds).toContain(past.recordId);
  });
});
