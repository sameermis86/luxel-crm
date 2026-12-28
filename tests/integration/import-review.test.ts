import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { withCtx, closeDb } from "@/db/client";
import { leads, leadEvents } from "@/db/schema";
import { previewImport, commitImport } from "@/server/import/csv";
import { autoMap } from "@/lib/csv-import";
import { createLead } from "@/server/leads/service";
import { freshOrg } from "../helpers";

let env: Awaited<ReturnType<typeof freshOrg>>;
const people = [["Ana", "Torres"], ["Bea", "Lopez"], ["Cara", "Singh"]] as const;
beforeAll(async () => {
  env = await freshOrg();
  for (const [f, l] of people) await withCtx(env.sys, (tx) => createLead(tx, env.sys, { firstName: f, lastName: l, email: `${f.toLowerCase()}@example.com`, eventType: "wedding" } as never));
});
afterAll(closeDb);

const csv = [
  ...people.map(([f, l]) => ({ "First name": f, "Last name": l, Email: `${f.toLowerCase()}@example.com`, Venue: "Paradise Banquet Hall" })),
  { "First name": "Dina", "Last name": "Rossi", Email: "dina@example.com", Venue: "" },
];
const opts = () => ({ fileName: "review.csv", mapping: autoMap(Object.keys(csv[0])), onDuplicate: "skip" as const });

describe("import review: a choice per duplicate row", () => {
  it("preview flags the three existing people as duplicates", async () => {
    const me = env.as(env.sameer);
    const p = await withCtx(me, (tx) => previewImport(tx, me, csv, opts()));
    expect({ n: p.newCount, d: p.duplicateCount }).toEqual({ n: 1, d: 3 });
    expect(p.rows[0].email).toBe("ana@example.com");
  });

  it("skip / merge / import as new are each applied as chosen", async () => {
    const me = env.as(env.sameer);
    const r = await withCtx(me, (tx) => commitImport(tx, me, csv, { ...opts(), decisions: { 1: "skip", 2: "merge", 3: "new" } }));
    expect({ created: r.created, merged: r.merged, skipped: r.skipped }).toEqual({ created: 2, merged: 1, skipped: 1 });
    const rows = await withCtx(me, (tx) => tx.select().from(leads).where(isNull(leads.duplicateOfId)));
    const by = (f: string) => rows.filter((x) => x.firstName === f);
    expect(by("Ana")).toHaveLength(1);
    expect(by("Ana")[0].venueName).toBeNull(); // skipped: untouched
    expect(by("Bea")).toHaveLength(1);
    expect(by("Bea")[0].venueName).toBe("Paradise Banquet Hall"); // merged: blank filled
    expect(by("Cara")).toHaveLength(2); // imported as a separate lead
    const created = by("Cara").find((x) => x.venueName)!;
    const [ev] = await withCtx(me, (tx) => tx.select().from(leadEvents).where(and(eq(leadEvents.leadId, created.id), eq(leadEvents.type, "imported"))));
    expect((ev.payload as { importedDespiteMatch?: string }).importedDespiteMatch).toBeTruthy(); // the choice is on record
  });
});
