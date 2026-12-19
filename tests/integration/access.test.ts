import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq, sql } from "drizzle-orm";
import postgres from "postgres";
import { withCtx, closeDb, type Ctx } from "@/db/client";
import { auditLog, leads, opsEvents, userAccess, MODULES, ROLES } from "@/db/schema";
import { createLead } from "@/server/leads/service";
import { saveMember, listTeam } from "@/server/team";
import { defaultLevel, levelNum } from "@/lib/access";
import { freshOrg, addUser, rejectsWith } from "../helpers";

let env: Awaited<ReturnType<typeof freshOrg>>;
let staff: { id: string; role: "staff" };
const as = (u: { id: string; role: "owner" | "manager" | "staff" }): Ctx => ({ orgId: env.orgId, userId: u.id, role: u.role, actorKind: "user" });

beforeAll(async () => {
  env = await freshOrg();
  staff = (await addUser(env.orgId, "Priya", "staff")) as { id: string; role: "staff" };
  await withCtx(env.sys, (tx) => createLead(tx, env.sys, { firstName: "Ava", lastName: "Lee", eventType: "wedding" }));
});
afterAll(closeDb);

describe("module access", () => {
  it("the database's role defaults match the app's", async () => {
    for (const r of ROLES)
      for (const m of MODULES) {
        const [row] = await withCtx(env.sys, (tx) => tx.execute<{ n: number }>(sql`select app.default_access(${r}, ${m}) as n`));
        expect([r, m, Number(row.n)]).toEqual([r, m, levelNum(defaultLevel(r, m))]);
      }
  });

  it("the database itself hides a module's data from someone without access, and blocks writes at view level", async () => {
    const owner = as({ id: env.sameer.id, role: "owner" });
    expect((await withCtx(as(staff), (tx) => tx.select().from(leads))).length).toBe(1); // staff default: sales edit

    await saveMember(owner, { id: staff.id, name: "Priya", email: "priya@luxeldecor.com", role: "staff", active: true, acceptsLeads: false, access: { sales: "none", ops: "view" } });
    expect(await withCtx(as(staff), (tx) => tx.select().from(leads))).toEqual([]);
    await rejectsWith(withCtx(as(staff), (tx) => createLead(tx, as(staff), { firstName: "Sneaky", eventType: "wedding" })), /row-level security/);
    // ops at view: can read, can't write
    await withCtx(as(staff), (tx) => tx.select().from(opsEvents));
    await rejectsWith(
      withCtx(as(staff), (tx) => tx.insert(opsEvents).values({ orgId: env.orgId, project: "1", gsUid: "x", gsStatus: "signed", name: "E", rawHash: "h" } as never)),
      /row-level security/,
    );
  });

  it("stores only what differs from the role default, audits changes, and protects the last owner", async () => {
    const owner = as({ id: env.sameer.id, role: "owner" });
    const rows = await withCtx(env.sys, (tx) => tx.select().from(userAccess).where(eq(userAccess.userId, staff.id)));
    expect(rows.map((r) => [r.module, r.level]).sort()).toEqual([["ops", "view"], ["sales", "none"]]);
    const team = await listTeam(owner);
    expect(team.find((t) => t.id === staff.id)!.access).toMatchObject({ sales: "none", ops: "view", finance: "none", admin: "none" });

    const log = await withCtx(env.sys, (tx) => tx.select().from(auditLog).where(eq(auditLog.target, `user:${staff.id}`)));
    expect(log.map((l) => l.action)).toContain("access.changed");
    expect((log.find((l) => l.action === "access.changed")!.metadata as any).changes.sales).toEqual({ from: "edit", to: "none" });

    // Sameer and Mansi are both owners: Sameer can't demote himself; demoting Mansi is fine while Sameer remains
    await expect(saveMember(owner, { id: env.sameer.id, name: "Sameer", email: env.sameer.email, role: "manager", active: true, acceptsLeads: false, access: {} })).rejects.toThrow(/your own owner/);
    await saveMember(owner, { id: env.mansi.id, name: "Mansi", email: env.mansi.email, role: "manager", active: true, acceptsLeads: true, access: {} });
    const mansiCtx = as({ id: env.mansi.id, role: "manager" });
    // a manager without Admin can't change people (the database refuses even if the app check were skipped)
    await expect(withCtx(mansiCtx, (tx) => tx.execute(sql`update users set role = 'owner' where id = ${env.mansi.id}`))).resolves.toBeDefined();
    const [m] = await withCtx(env.sys, (tx) => tx.execute<{ role: string }>(sql`select role from users where id = ${env.mansi.id}`));
    expect(m.role).toBe("manager");
  });

  it("the audit log can't be edited or deleted", async () => {
    const own = postgres(process.env.TEST_DATABASE_OWNER_URL!, { max: 1 });
    try {
      await expect(own`update audit_log set action = 'x'`).rejects.toThrow(/append-only/);
      await expect(own`delete from audit_log`).rejects.toThrow(/append-only/);
    } finally {
      await own.end();
    }
  });
});

describe("removing someone from the team", () => {
  it("keeps their history, moves their open work, ends their access, and can be undone", async () => {
    const { removeMember, restoreMember } = await import("@/server/team");
    const { leads: L, followUps: F, users: U, leadEvents: E } = await import("@/db/schema");
    const { and: AND, isNull: NULL } = await import("drizzle-orm");
    const { setFollowUp } = await import("@/server/leads/service");
    const owner = as({ id: env.sameer.id, role: "owner" });
    const leaver = await addUser(env.orgId, "Leah", "staff", true);
    const lead = await withCtx(env.sys, (tx) => createLead(tx, env.sys, { firstName: "Noor", lastName: "Ali", eventType: "wedding", ownerId: leaver.id } as never));
    await withCtx(env.sys, (tx) => setFollowUp(tx, env.sys, lead.id, { dueAt: new Date(Date.now() + 86_400_000), ownerId: leaver.id }));
    const deleted: string[] = [];
    const admin = { auth: { admin: { deleteUser: async (id: string) => { deleted.push(id); return { error: null }; } } } };

    await expect(removeMember(owner, { id: env.sameer.id, reassignTo: null })).rejects.toThrow(/yourself/);
    await expect(removeMember(owner, { id: leaver.id, reassignTo: null })).rejects.toThrow(/takes over/);

    const r = await removeMember(owner, { id: leaver.id, reassignTo: env.mansi.id }, { admin });
    expect(r).toMatchObject({ name: "Leah", leads: 1, followUps: 1, to: "Mansi" });
    const [u] = await withCtx(env.sys, (tx) => tx.select().from(U).where(eq(U.id, leaver.id)));
    expect(u).toMatchObject({ active: false, acceptsLeads: false });
    expect(u.removedAt).not.toBeNull();
    expect(u.removedBy).toBe(env.sameer.id);
    const [l] = await withCtx(env.sys, (tx) => tx.select().from(L).where(eq(L.id, lead.id)));
    expect(l.ownerId).toBe(env.mansi.id);
    const fus = await withCtx(env.sys, (tx) => tx.select().from(F).where(AND(eq(F.leadId, lead.id), NULL(F.doneAt))));
    expect(fus.every((f) => f.ownerId === env.mansi.id)).toBe(true);
    const ev = await withCtx(env.sys, (tx) => tx.select().from(E).where(eq(E.leadId, lead.id)));
    expect(ev.some((e) => e.actorId === env.sameer.id)).toBe(true); // the move is on the lead's timeline, by the remover
    const a = await withCtx(env.sys, (tx) => tx.select().from(auditLog).where(eq(auditLog.target, `user:${leaver.id}`)));
    expect(a.map((x) => x.action)).toContain("user.removed");
    expect(deleted).toEqual([]); // never signed in: no login to delete

    // the email can't be re-added as a new person; restore brings them back (still unable to sign in)
    await expect(saveMember(owner, { name: "Leah 2", email: "leah@luxeldecor.com", role: "staff", active: true, acceptsLeads: false, access: {} })).rejects.toThrow(/restore/);
    await restoreMember(owner, leaver.id);
    const [back] = await withCtx(env.sys, (tx) => tx.select().from(U).where(eq(U.id, leaver.id)));
    expect(back).toMatchObject({ removedAt: null, active: false });
  });

  it("protects the last owner", async () => {
    const { removeMember } = await import("@/server/team");
    // earlier in this file Mansi became a manager, so Sameer is the only active owner
    const owners = (await listTeam(env.sys)).filter((p) => p.role === "owner" && p.active);
    expect(owners.map((o) => o.id)).toEqual([env.sameer.id]);
    const admin = as({ id: env.mansi.id, role: "manager" });
    await expect(removeMember(admin, { id: env.sameer.id, reassignTo: env.mansi.id })).rejects.toThrow(/at least one active owner/);
  });
});
