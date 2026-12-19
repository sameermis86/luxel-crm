import { and, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { withCtx, type Ctx } from "@/db/client";
import { ROLES, MODULES, ACCESS_LEVELS, followUps, leads, userAccess, users, type AccessLevel, type Module } from "@/db/schema";
import { updateLead } from "./leads/service";
import { defaultLevel, effectiveAccess } from "@/lib/access";
import { audit } from "./audit";

export const memberSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().toLowerCase().email(),
  role: z.enum(ROLES),
  active: z.boolean(),
  acceptsLeads: z.boolean(),
  access: z.record(z.enum(MODULES), z.enum(ACCESS_LEVELS)).default({}),
});
export type MemberInput = z.infer<typeof memberSchema>;

export class TeamError extends Error {}

const CLOSED = ["won", "lost", "unqualified", "not_reachable"] as const;

/**
 * Everyone with their effective module levels, which ones are explicit (vs the role's default), and how much open
 * work they own (for "Remove from team"). Removed people come back too, flagged by `removedAt`.
 */
export async function listTeam(ctx: Ctx) {
  return withCtx(ctx, async (tx) => {
    const people = await tx.select().from(users).orderBy(users.name);
    const rows = people.length ? await tx.select().from(userAccess).where(inArray(userAccess.userId, people.map((p) => p.id))) : [];
    const openLeads = await tx
      .select({ ownerId: leads.ownerId, n: sql<number>`count(*)::int` })
      .from(leads)
      .where(and(isNull(leads.duplicateOfId), isNull(leads.archivedAt), notInArray(leads.status, [...CLOSED])))
      .groupBy(leads.ownerId);
    const openFollowUps = await tx
      .select({ ownerId: followUps.ownerId, n: sql<number>`count(*)::int` })
      .from(followUps)
      .where(isNull(followUps.doneAt))
      .groupBy(followUps.ownerId);
    return people.map((p) => {
      const explicit: Partial<Record<Module, AccessLevel>> = {};
      for (const r of rows) if (r.userId === p.id) explicit[r.module as Module] = r.level as AccessLevel;
      return {
        ...p,
        explicit,
        access: effectiveAccess(p.role, explicit),
        openLeads: openLeads.find((x) => x.ownerId === p.id)?.n ?? 0,
        openFollowUps: openFollowUps.find((x) => x.ownerId === p.id)?.n ?? 0,
      };
    });
  });
}

type AdminAuth = { auth: { admin: { deleteUser(id: string): Promise<{ error: { message: string } | null }> } } };

/**
 * Remove someone from the team. Their history stays (leads, timelines, audit log, ops sign-offs still name them), so
 * nothing is deleted: they can no longer sign in (inactive, sessions ended, Supabase login deleted), stop receiving
 * leads, drop out of the team list, and their open leads and follow-ups move to `reassignTo` (lead changes go through
 * updateLead, so each one is on the lead's timeline). Guards: not yourself, not the last active owner.
 */
export async function removeMember(ctx: Ctx, input: { id: string; reassignTo: string | null }, deps: { admin?: AdminAuth | null; now?: Date } = {}) {
  const v = z.object({ id: z.string().uuid(), reassignTo: z.string().uuid().nullable() }).parse(input);
  const now = deps.now ?? new Date();
  if (v.id === ctx.userId) throw new TeamError("You can't remove yourself");
  if (v.reassignTo === v.id) throw new TeamError("Choose someone else to take over their work");
  // the caller has authorized users:manage; the move touches Sales tables too, so it runs with system rights in the
  // database while every event and audit entry still names the person who removed them
  const as: Ctx = { ...ctx, role: "system" };
  const result = await withCtx(as, async (tx) => {
    const [u] = await tx.select().from(users).where(eq(users.id, v.id));
    if (!u) throw new TeamError("User not found");
    if (u.removedAt) throw new TeamError(`${u.name} was already removed`);
    if (u.role === "owner" && u.active) {
      const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(users).where(and(eq(users.role, "owner"), eq(users.active, true)));
      if (n <= 1) throw new TeamError("There must always be at least one active owner");
    }
    let target: typeof u | undefined;
    if (v.reassignTo) {
      [target] = await tx.select().from(users).where(eq(users.id, v.reassignTo));
      if (!target || !target.active || target.removedAt) throw new TeamError("Their work can only move to an active team member");
    }
    const myLeads = await tx
      .select({ id: leads.id })
      .from(leads)
      .where(and(eq(leads.ownerId, u.id), isNull(leads.duplicateOfId), isNull(leads.archivedAt), notInArray(leads.status, [...CLOSED])));
    const [{ n: fuCount }] = await tx.select({ n: sql<number>`count(*)::int` }).from(followUps).where(and(eq(followUps.ownerId, u.id), isNull(followUps.doneAt)));
    if ((myLeads.length || fuCount) && !target) throw new TeamError(`Choose who takes over ${u.name}'s ${myLeads.length} open leads and ${fuCount} follow-ups`);

    for (const l of myLeads) await updateLead(tx, as, l.id, { ownerId: target!.id }, { now, payload: { via: "member_removed", removedUserId: u.id } });
    if (fuCount) await tx.update(followUps).set({ ownerId: target!.id }).where(and(eq(followUps.ownerId, u.id), isNull(followUps.doneAt)));

    await tx.delete(userAccess).where(eq(userAccess.userId, u.id));
    await tx
      .update(users)
      .set({ active: false, acceptsLeads: false, removedAt: now, removedBy: ctx.userId, sessionsValidAfter: now })
      .where(eq(users.id, u.id));
    await audit(tx, ctx, "user.removed", `user:${u.id}`, { name: u.name, email: u.email, role: u.role, reassignedTo: target?.id ?? null, leads: myLeads.length, followUps: fuCount });
    return { user: u, leads: myLeads.length, followUps: fuCount, target: target ?? null };
  });

  // their Supabase login: deleted so the email can't sign in again (they're also inactive, which already blocks it)
  let loginDeleted = false;
  if (result.user.authUserId && deps.admin) {
    const { error } = await deps.admin.auth.admin.deleteUser(result.user.authUserId);
    if (error) console.error("[team] deleting the login failed", error.message);
    else {
      loginDeleted = true;
      await withCtx(ctx, async (tx) => {
        await tx.update(users).set({ authUserId: null }).where(eq(users.id, result.user.id));
        await audit(tx, ctx, "auth.login_deleted", `user:${result.user.id}`, {});
      });
    }
  }
  return { name: result.user.name, leads: result.leads, followUps: result.followUps, to: result.target?.name ?? null, loginDeleted };
}

/** Undo a removal: back on the team as inactive (tick "Can sign in" and send an invite to let them in again). */
export async function restoreMember(ctx: Ctx, id: string) {
  const uid = z.string().uuid().parse(id);
  return withCtx(ctx, async (tx) => {
    const [u] = await tx.select().from(users).where(eq(users.id, uid));
    if (!u || !u.removedAt) throw new TeamError("Nothing to restore");
    await tx.update(users).set({ removedAt: null, removedBy: null }).where(eq(users.id, uid));
    await audit(tx, ctx, "user.restored", `user:${uid}`, { name: u.name, email: u.email });
    return { name: u.name };
  });
}

/**
 * Add or update a team member and their module access, with an audit entry for every change.
 * Guards: you can't demote or deactivate yourself, and there must always be an active owner.
 * Role, access and active state apply on the person's next click (they're re-read on every request).
 */
export async function saveMember(ctx: Ctx, input: MemberInput, now = new Date()) {
  const v = memberSchema.parse(input);
  return withCtx(ctx, async (tx) => {
    const before = v.id ? (await tx.select().from(users).where(eq(users.id, v.id)))[0] : undefined;
    if (v.id && !before) throw new TeamError("User not found");
    if (v.id === ctx.userId && (v.role !== "owner" || !v.active)) throw new TeamError("You can't remove your own owner access");
    if (before?.role === "owner" && (v.role !== "owner" || !v.active)) {
      const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(users).where(and(eq(users.role, "owner"), eq(users.active, true)));
      if (n <= 1) throw new TeamError("There must always be at least one active owner");
    }

    if (before?.removedAt) throw new TeamError(`${before.name} was removed from the team: restore them first`);
    if (!before) {
      const [clash] = await tx.select().from(users).where(sql`lower(${users.email}) = ${v.email}`);
      if (clash?.removedAt) throw new TeamError(`${v.email} belongs to ${clash.name}, who was removed: restore them under "Removed" instead`);
    }
    const vals = { name: v.name, email: v.email, role: v.role, active: v.active, acceptsLeads: v.acceptsLeads };
    let id = v.id;
    if (before) await tx.update(users).set(vals).where(eq(users.id, before.id));
    else id = (await tx.insert(users).values({ ...vals, orgId: ctx.orgId }).returning({ id: users.id }))[0].id;

    // module levels: store only what differs from the role's default (owners: always everything)
    const prevRows = await tx.select().from(userAccess).where(eq(userAccess.userId, id!));
    const prev = effectiveAccess(before?.role ?? v.role, Object.fromEntries(prevRows.map((r) => [r.module, r.level])) as Partial<Record<Module, AccessLevel>>);
    await tx.delete(userAccess).where(eq(userAccess.userId, id!));
    const explicit: Partial<Record<Module, AccessLevel>> = {};
    if (v.role !== "owner") {
      for (const m of MODULES) {
        const lvl = v.access[m];
        if (lvl && lvl !== defaultLevel(v.role, m)) {
          explicit[m] = lvl;
          await tx.insert(userAccess).values({ orgId: ctx.orgId, userId: id!, module: m, level: lvl, updatedBy: ctx.userId, updatedAt: now });
        }
      }
    }
    const next = effectiveAccess(v.role, explicit);

    const changes: Record<string, { from: unknown; to: unknown }> = {};
    if (before) for (const k of ["name", "email", "role", "active", "acceptsLeads"] as const) if (before[k] !== vals[k]) changes[k] = { from: before[k], to: vals[k] };
    const accessChanges = Object.fromEntries(MODULES.filter((m) => !before || prev[m] !== next[m]).map((m) => [m, { from: before ? prev[m] : null, to: next[m] }]));

    if (!before) await audit(tx, ctx, "user.created", `user:${id}`, { email: v.email, role: v.role, access: next });
    else {
      if (Object.keys(changes).length) await audit(tx, ctx, "user.updated", `user:${id}`, { changes });
      if (Object.keys(accessChanges).length) await audit(tx, ctx, "access.changed", `user:${id}`, { changes: accessChanges });
      // role, access and active are re-read on every request, so they apply at once; a new email
      // address belongs to (possibly) another login, so sessions of the old one end
      if (changes.email && id !== ctx.userId) await tx.update(users).set({ sessionsValidAfter: now, authUserId: null }).where(eq(users.id, id!));
    }
    return { id: id!, access: next, created: !before };
  });
}
