import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { withCtx, closeDb } from "@/db/client";
import { leads } from "@/db/schema";
import { ingestLead } from "@/server/leads/intake";
import { addNote } from "@/server/leads/service";
import { archiveCalendarEntryLeads } from "@/server/integrations/setmore";
import { freshOrg } from "../helpers";

let env: Awaited<ReturnType<typeof freshOrg>>;
const fromCalendar = (name: string, uid: string, project: string | null, status: "won" | "proposal_sent" = "won", title = name) =>
  withCtx(env.sys, (tx) =>
    ingestLead(tx, env.sys, { fullName: name, eventType: "wedding", eventDate: "2027-05-01", status, message: `From Goodshuffle Pro: ${title}`, explicitSource: "goodshuffle", explicitChannel: "goodshuffle" } as never,
      { mode: "import", submissionId: `goodshuffle:${uid}`, onDuplicate: "merge_blanks", autoAssign: false, autoFollowUp: false, rawPayload: { goodshuffleStatus: "Signed", eventUid: uid, project } } as never),
  ).then((r) => r.lead!);

beforeAll(async () => { env = await freshOrg(); });
afterAll(closeDb);

describe("leads made from calendar entries that weren't Goodshuffle projects", () => {
  it("counts first, then archives them; real projects and worked-on leads stay", async () => {
    const meeting = await fromCalendar("Consultation Lia Chen", "abc123@setmore.com", null);
    const other = await fromCalendar("Studio visit", "zzz@google.com", null, "proposal_sent");
    const real = await fromCalendar("Nina Okafor", "gsp-1", "231716065", "won", "Okafor Wedding"); // client name, not the title
    const touched = await fromCalendar("Consultation Joe Doe", "def@setmore.com", null);
    const titled = await fromCalendar("Smith Site Visit - Venue", "gsp-2", "231716099", "proposal_sent"); // project, but named after the title
    const titledWon = await fromCalendar("Jones Delivery - Venue", "gsp-3", "231716100"); // Won: left and counted
    const me = env.as(env.sameer);
    await withCtx(me, (tx) => addNote(tx, me, touched.id, "Real client, called"));

    const get = async (id: string) => (await withCtx(env.sys, (tx) => tx.select().from(leads).where(eq(leads.id, id))))[0];
    const dry = await archiveCalendarEntryLeads(env.sys, new Date(), { dryRun: true });
    expect(dry).toMatchObject({ candidates: 4, setmoreUid: 1, won: 2, wonKept: 1, archived: 0 });
    const r = await archiveCalendarEntryLeads(env.sys);
    expect(r.archived).toBe(3); // the Setmore meeting (Won, no project), the studio visit, the site visit
    expect((await get(titled.id)).archivedAt).toBeTruthy();
    expect((await get(titledWon.id)).archivedAt).toBeNull(); // Won with a project number: left
    expect((await get(meeting.id)).archivedAt).toBeTruthy();
    expect((await get(other.id)).archivedAt).toBeTruthy();
    expect((await get(real.id)).archivedAt).toBeNull();
    expect((await get(touched.id)).archivedAt).toBeNull();
  });
});
