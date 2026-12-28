"use server";

import { PURPOSES, type Purpose } from "@/lib/playbook";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { applyCopilot } from "@/server/copilot";
import { checklistGate, setCheck } from "@/server/checklist";
import { and, eq, inArray } from "drizzle-orm";
import { withCtx } from "@/db/client";
import { appointments, leads, notifications, savedViews, LOST_REASONS, STATUSES, EVENT_TYPES, SOURCES, TIERS } from "@/db/schema";
import { requireSession, ctxFor, authorize, ForbiddenError } from "@/server/auth";
import {
  updateLead,
  logActivity,
  setFollowUp,
  completeFollowUp,
  LeadError,
} from "@/server/leads/service";
import { assignLead } from "@/server/leads/assignment";
import { ingestLead } from "@/server/leads/intake";
import { findDuplicates } from "@/server/leads/duplicates";
import { dismissDuplicate } from "@/server/leads/duplicates";
import { getSettings } from "@/server/settings";
import { allMatchingLeads } from "@/server/leads/queries";
import { parseLeadFilter } from "@/lib/lead-filters";
import { parseBudgetRange } from "@/lib/normalize";
import { suggestNextFollowUp } from "@/lib/business-hours";
import { fromZonedTime } from "date-fns-tz";
import { TZ } from "@/lib/dates";

export type ActionResult = { ok: true; message?: string; data?: any } | { ok: false; error: string; data?: any };

async function run(fn: () => Promise<ActionResult | void>): Promise<ActionResult> {
  try {
    return (await fn()) ?? { ok: true };
  } catch (e: any) {
    if (e?.digest?.startsWith?.("NEXT_REDIRECT")) throw e;
    if (e instanceof LeadError || e instanceof ForbiddenError) return { ok: false, error: e.message };
    if (e instanceof z.ZodError) return { ok: false, error: e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") };
    console.error(e);
    return { ok: false, error: "Something went wrong. Please try again." };
  }
}

const str = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return v === null ? undefined : String(v).trim();
};
const nullable = (fd: FormData, k: string) => {
  const v = str(fd, k);
  return v === undefined ? undefined : v === "" ? null : v;
};
const num = (fd: FormData, k: string) => {
  const v = str(fd, k);
  if (v === undefined) return undefined;
  if (v === "") return null;
  const n = Number(v.replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? n : null;
};
/** datetime-local value is Toronto wall time */
const localDate = (v: string | undefined | null) => (v ? fromZonedTime(v, TZ) : null);

/* ----------------------------- create ------------------------------------- */

export async function createLeadAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const session = await requireSession();
  const ctx = ctxFor(session);
  let leadId = "";
  const res = await run(async () => {
    authorize(session, "leads:write");
    const budget = parseBudgetRange(str(fd, "budget") ?? "");
    const source = z.enum(SOURCES).parse(str(fd, "source") || "phone");
    const channel = z.enum(SOURCES).nullable().parse(nullable(fd, "captureChannel") ?? null);
    const input = {
      firstName: nullable(fd, "firstName") ?? null,
      lastName: nullable(fd, "lastName") ?? null,
      partnerName: nullable(fd, "partnerName") ?? null,
      email: nullable(fd, "email") ?? null,
      phone: nullable(fd, "phone") ?? null,
      eventType: z.enum(EVENT_TYPES).parse(str(fd, "eventType") || "wedding"),
      eventDate: nullable(fd, "eventDate") ?? null,
      venueName: nullable(fd, "venueName") ?? null,
      venueCity: nullable(fd, "venueCity") ?? null,
      guestCount: num(fd, "guestCount") ?? null,
      budgetMin: budget.min,
      budgetMax: budget.max,
      tierInterest: z.enum(TIERS).nullable().parse(nullable(fd, "tierInterest") ?? null),
      servicesRequested: fd.getAll("services").map(String),
      message: nullable(fd, "message") ?? null,
      sourceDetail: nullable(fd, "sourceDetail") ?? null,
      explicitSource: source,
      explicitChannel: channel ?? (["phone", "email", "walk_in", "instagram", "facebook", "wedding_show"].includes(source) ? source : null),
    };
    if (!input.firstName && !input.lastName && !input.email && !input.phone) {
      return { ok: false, error: "Enter at least a name, email or phone." };
    }
    const r = await withCtx(ctx, (tx) => ingestLead(tx, ctx, input, { mode: "manual", rawPayload: { form: "manual" } }));
    leadId = r.lead!.id;
  });
  if (!res.ok) return res;
  revalidatePath("/leads");
  redirect(`/leads/${leadId}?created=1`);
}

/** Live duplicate check while typing in the New lead form. */
export async function checkDuplicatesAction(probe: {
  email?: string;
  phone?: string;
  firstName?: string;
  lastName?: string;
  partnerName?: string;
  eventDate?: string;
}) {
  const session = await requireSession();
  const ctx = ctxFor(session);
  const clean = Object.fromEntries(Object.entries(probe).map(([k, v]) => [k, v?.trim() || null]));
  const matches = await withCtx(ctx, (tx) => findDuplicates(tx, ctx, clean));
  return matches.slice(0, 5).map((m) => ({
    id: m.lead.id,
    recordId: m.lead.recordId,
    name: [m.lead.firstName, m.lead.lastName].filter(Boolean).join(" "),
    eventType: m.lead.eventType,
    eventDate: m.lead.eventDate,
    confidence: m.confidence,
    reasons: m.reasons,
  }));
}

/* ----------------------------- edit --------------------------------------- */

const editable = ["firstName", "lastName", "partnerName", "email", "phone", "venueName", "venueCity", "message", "sourceDetail"] as const;

export async function updateLeadFieldsAction(leadId: string, _: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const session = await requireSession();
  const ctx = ctxFor(session);
  const res = await run(async () => {
    authorize(session, "leads:write");
    const patch: Record<string, unknown> = {};
    for (const k of editable) if (fd.has(k)) patch[k] = nullable(fd, k);
    if (fd.has("eventType")) patch.eventType = z.enum(EVENT_TYPES).parse(str(fd, "eventType"));
    if (fd.has("eventDate")) patch.eventDate = nullable(fd, "eventDate");
    if (fd.has("source")) patch.source = z.enum(SOURCES).parse(str(fd, "source"));
    if (fd.has("tierInterest")) patch.tierInterest = z.enum(TIERS).nullable().parse(nullable(fd, "tierInterest"));
    for (const k of ["guestCount", "budgetMin", "budgetMax", "estimateTotal", "quoteValue"]) {
      if (fd.has(k)) patch[k] = num(fd, k);
    }
    if (fd.has("services")) patch.servicesRequested = String(fd.get("services")).split(",").map((s) => s.trim()).filter(Boolean);
    const { changed } = await withCtx(ctx, (tx) => updateLead(tx, ctx, leadId, patch as any));
    return { ok: true, message: changed.length ? `Saved (${changed.length} change${changed.length === 1 ? "" : "s"})` : "No changes" };
  });
  revalidatePath(`/leads/${leadId}`);
  return res;
}

export async function changeStatusAction(leadId: string, _: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const session = await requireSession();
  const ctx = ctxFor(session);
  const res = await run(async () => {
    authorize(session, "leads:write");
    const status = z.enum(STATUSES).parse(str(fd, "status"));
    const patch: Record<string, unknown> = { status };
    if (status === "won" && fd.has("quoteValue")) patch.quoteValue = num(fd, "quoteValue");
    if (status === "lost") {
      patch.lostReason = z.enum(LOST_REASONS).nullable().parse(nullable(fd, "lostReason") ?? null);
      patch.lostReasonDetail = nullable(fd, "lostReasonDetail") ?? null;
    }
    if (status === "unqualified") patch.unqualifiedReason = nullable(fd, "unqualifiedReason") ?? null;
    if (status === "proposal_sent" && fd.has("quoteValue")) patch.quoteValue = num(fd, "quoteValue");
    const consultAt = localDate(str(fd, "consultAt"));
    const open = await withCtx(ctx, (tx) => checklistGate(tx, ctx, leadId, status));
    if (open.length && fd.get("confirmChecklist") !== "1") return { ok: false, error: `${open.length} exit item${open.length === 1 ? "" : "s"} not done: ${open.join(", ")}. Tick them, or move anyway.`, data: { openChecklist: open } };
    await withCtx(ctx, async (tx) => {
      const { lead } = await updateLead(tx, ctx, leadId, patch as any, open.length ? { payload: { checklistOverride: open } } : {});
      if (status === "consult_scheduled" && consultAt) {
        await logActivity(tx, ctx, leadId, { kind: "meeting", summary: `Consult booked for ${str(fd, "consultAt")?.replace("T", " ")}`, occurredAt: new Date() });
      }
      if (fd.get("setFollowUp") === "1" && !["won", "lost", "unqualified", "not_reachable"].includes(lead.status)) {
        const s = await getSettings(tx, ctx.orgId);
        await setFollowUp(tx, ctx, leadId, { dueAt: suggestNextFollowUp(status, new Date(), s.followUps, consultAt), note: `After status → ${status.replace(/_/g, " ")}` });
      }
    });
  });
  revalidatePath(`/leads/${leadId}`);
  return res;
}

/**
 * Status change straight from the leads list. Same rules as the lead page (allowed
 * transitions, reasons for lost/unqualified), logged in the timeline. An open lead with
 * no follow-up gets the default one for its new stage.
 */
export async function changeStatusInlineAction(
  leadId: string,
  input: { status: string; lostReason?: string | null; unqualifiedReason?: string | null; confirmChecklist?: boolean },
): Promise<ActionResult> {
  const session = await requireSession();
  const ctx = ctxFor(session);
  const res = await run(async () => {
    authorize(session, "leads:write");
    const status = z.enum(STATUSES).parse(input.status);
    const open = await withCtx(ctx, (tx) => checklistGate(tx, ctx, z.string().uuid().parse(leadId), status));
    if (open.length && !input.confirmChecklist) return { ok: false, error: `${open.length} exit item${open.length === 1 ? "" : "s"} not done: ${open.join(", ")}`, data: { openChecklist: open } };
    const patch: Record<string, unknown> = { status };
    if (status === "lost") patch.lostReason = z.enum(LOST_REASONS).parse(input.lostReason);
    if (status === "unqualified") patch.unqualifiedReason = z.string().trim().min(1, "Give a reason").max(500).parse(input.unqualifiedReason ?? "");
    const lead = await withCtx(ctx, async (tx) => {
      const { lead } = await updateLead(tx, ctx, z.string().uuid().parse(leadId), patch as any, open.length ? { payload: { checklistOverride: open } } : {});
      if (!["won", "lost", "unqualified", "not_reachable"].includes(lead.status) && !lead.nextFollowUpAt) {
        const s = await getSettings(tx, ctx.orgId);
        await setFollowUp(tx, ctx, lead.id, { dueAt: suggestNextFollowUp(status, new Date(), s.followUps), note: `After status → ${status.replace(/_/g, " ")}` });
      }
      return lead;
    });
    return { ok: true, message: "Status updated", data: { status: lead.status } };
  });
  revalidatePath("/leads");
  revalidatePath(`/leads/${leadId}`);
  return res;
}

export async function logActivityAction(leadId: string, _: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const session = await requireSession();
  const ctx = ctxFor(session);
  const res = await run(async () => {
    authorize(session, "leads:write");
    const kind = z.enum(["call", "email", "meeting", "note"]).parse(str(fd, "kind"));
    const summary = str(fd, "summary") ?? "";
    if (kind === "note" && !summary) return { ok: false, error: "Write a note first." };
    const result = await withCtx(ctx, async (tx) => {
      const { lead } = await logActivity(tx, ctx, leadId, {
        kind,
        summary,
        direction: (str(fd, "direction") as "inbound" | "outbound") || "outbound",
        outcome: str(fd, "outcome") || undefined,
        occurredAt: localDate(str(fd, "occurredAt")) ?? undefined,
      });
      const s = await getSettings(tx, ctx.orgId);
      return { lead, suggestion: suggestNextFollowUp(lead.status, new Date(), s.followUps) };
    });
    return { ok: true, message: "Logged", data: { suggestFollowUp: kind !== "note", suggestedAt: result.suggestion.toISOString() } };
  });
  revalidatePath(`/leads/${leadId}`);
  return res;
}

export async function setFollowUpAction(leadId: string, _: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const session = await requireSession();
  const ctx = ctxFor(session);
  const res = await run(async () => {
    authorize(session, "leads:write");
    const dueAt = localDate(str(fd, "dueAt"));
    if (!dueAt) return { ok: false, error: "Pick a date and time." };
    await withCtx(ctx, (tx) => setFollowUp(tx, ctx, leadId, { dueAt, note: nullable(fd, "note") ?? null, ownerId: nullable(fd, "ownerId") ?? undefined }));
    return { ok: true, message: "Follow-up set" };
  });
  revalidatePath(`/leads/${leadId}`);
  revalidatePath("/follow-ups");
  return res;
}

export async function completeFollowUpAction(followUpId: string, leadId: string) {
  const session = await requireSession();
  const ctx = ctxFor(session);
  await withCtx(ctx, (tx) => completeFollowUp(tx, ctx, followUpId));
  revalidatePath(`/leads/${leadId}`);
  revalidatePath("/follow-ups");
}

export async function reassignAction(leadId: string, _: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const session = await requireSession();
  const ctx = ctxFor(session);
  const res = await run(async () => {
    authorize(session, "leads:write");
    const ownerId = nullable(fd, "ownerId") ?? null;
    await withCtx(ctx, (tx) => assignLead(tx, ctx, leadId, ownerId, { how: "manual" }));
    return { ok: true, message: "Reassigned" };
  });
  revalidatePath(`/leads/${leadId}`);
  return res;
}

export async function dismissDuplicateAction(candidateId: string, leadId: string) {
  const session = await requireSession();
  const ctx = ctxFor(session);
  await withCtx(ctx, (tx) => dismissDuplicate(tx, ctx, candidateId));
  revalidatePath(`/leads/${leadId}`);
}

export async function markNotificationRead(id: string) {
  const session = await requireSession();
  const ctx = ctxFor(session);
  await withCtx(ctx, (tx) => tx.update(notifications).set({ readAt: new Date() }).where(and(eq(notifications.id, id), eq(notifications.userId, session.userId))));
}

/* ----------------------------- bulk --------------------------------------- */

export async function bulkAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const session = await requireSession();
  const ctx = ctxFor(session);
  const res = await run(async () => {
    authorize(session, "leads:bulk");
    const op = z.enum(["assign", "status", "follow_up"]).parse(str(fd, "op"));
    let ids = fd.getAll("ids").map(String).filter(Boolean);
    const scope = str(fd, "scope");
    const now = new Date();
    const result = await withCtx(ctx, async (tx) => {
      const settings = await getSettings(tx, ctx.orgId);
      if (scope === "filter") {
        const filter = parseLeadFilter(new URLSearchParams(str(fd, "query") ?? ""));
        ids = (await allMatchingLeads(tx, filter, { now, userId: session.userId, settings }, 2000)).map((r) => r.id);
      }
      if (!ids.length) return { done: 0, errors: [] as string[] };
      let done = 0;
      const errors: string[] = [];
      for (const id of ids) {
        try {
          // each lead in a savepoint, so one invalid transition doesn't sink the batch
          await tx.transaction(async (sp) => {
            if (op === "assign") await assignLead(sp, ctx, id, nullable(fd, "ownerId") ?? null, { how: "bulk" });
            if (op === "status") {
              const status = z.enum(STATUSES).parse(str(fd, "status"));
              const patch: Record<string, unknown> = { status };
              if (status === "lost") patch.lostReason = z.enum(LOST_REASONS).parse(str(fd, "lostReason") || "other");
              if (status === "unqualified") patch.unqualifiedReason = str(fd, "unqualifiedReason") || "Bulk update";
              await updateLead(sp, ctx, id, patch as any, { settings });
            }
            if (op === "follow_up") {
              const dueAt = localDate(str(fd, "dueAt"));
              if (!dueAt) throw new LeadError("Pick a date");
              await setFollowUp(sp, ctx, id, { dueAt, note: nullable(fd, "note") ?? "Bulk follow-up" });
            }
          });
          done++;
        } catch (e: any) {
          errors.push(e?.message ?? String(e));
        }
      }
      return { done, errors };
    });
    const uniqueErrors = [...new Set(result.errors)].slice(0, 3);
    return result.errors.length
      ? { ok: true, message: `Updated ${result.done}; ${result.errors.length} skipped (${uniqueErrors.join("; ")})` }
      : { ok: true, message: `Updated ${result.done} lead${result.done === 1 ? "" : "s"}` };
  });
  revalidatePath("/leads");
  return res;
}

/* ----------------------------- saved views -------------------------------- */

export async function saveViewAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const session = await requireSession();
  const ctx = ctxFor(session);
  const res = await run(async () => {
    const name = str(fd, "name");
    if (!name) return { ok: false, error: "Name the view" };
    await withCtx(ctx, (tx) => tx.insert(savedViews).values({ orgId: ctx.orgId, userId: session.userId, name, query: str(fd, "query") ?? "" }));
    return { ok: true, message: "View saved" };
  });
  revalidatePath("/leads");
  return res;
}

export async function deleteViewAction(id: string) {
  const session = await requireSession();
  const ctx = ctxFor(session);
  await withCtx(ctx, (tx) => tx.delete(savedViews).where(inArray(savedViews.id, [id])));
  revalidatePath("/leads");
}

/* ----------------------------- Setmore ------------------------------------- */

/** A Setmore booking with no matching lead → a new lead (status follows the booking), linked to it. */
export async function addLeadFromAppointmentAction(appointmentId: string): Promise<ActionResult> {
  const session = await requireSession();
  let leadId = "";
  const res = await run(async () => {
    authorize(session, "leads:write");
    const id = z.string().uuid().parse(appointmentId);
    const ctx = ctxFor(session);
    return withCtx(ctx, async (tx) => {
      const [a] = await tx.select().from(appointments).where(eq(appointments.id, id));
      if (!a) throw new LeadError("Booking not found");
      if (a.leadId) {
        leadId = a.leadId;
        return;
      }
      const now = new Date();
      const when = a.startsAt.toLocaleString("en-CA", { timeZone: TZ, dateStyle: "medium", timeStyle: "short" });
      const r = await ingestLead(
        tx,
        ctx,
        {
          fullName: a.customerName,
          email: a.email,
          phone: a.phoneE164,
          status: a.status === "confirmed" ? (a.startsAt >= now ? "consult_scheduled" : "consult_held") : "new",
          message: `${a.status === "cancelled" ? "Cancelled booking" : "Booked"} in Setmore: ${a.serviceName ?? "consultation"} on ${when}`,
          explicitSource: "other",
          sourceDetail: "Setmore booking",
        },
        { mode: "manual", rawPayload: { form: "setmore", appointmentId: a.externalId } },
      );
      leadId = r.lead!.id;
      await tx.update(appointments).set({ leadId }).where(eq(appointments.id, id));
    });
  });
  if (res.ok) revalidatePath("/leads");
  return res.ok ? { ok: true, data: { leadId }, message: "Lead added" } : res;
}

/** Owners: move leads forward from their Setmore bookings (the plan shown in the Consultations panel). */
export async function applyConsultStatusesAction(): Promise<ActionResult> {
  const session = await requireSession();
  let out = { planned: 0, applied: 0, errors: [] as { recordId: string; error: string }[] };
  const res = await run(async () => {
    authorize(session, "settings:manage");
    const { applyConsultStatuses } = await import("@/server/integrations/setmore");
    out = await applyConsultStatuses(ctxFor(session));
  });
  if (!res.ok) return res;
  revalidatePath("/leads");
  revalidatePath("/");
  return {
    ok: true,
    data: out,
    message: `Updated ${out.applied} lead${out.applied === 1 ? "" : "s"}${out.errors.length ? `; ${out.errors.length} couldn't move (${out.errors.slice(0, 3).map((e) => `${e.recordId}: ${e.error}`).join("; ")})` : ""}`,
  };
}

/** Owners: run the Setmore sync now (same steps as the daily cron), e.g. right after replacing the API token. */
export async function syncSetmoreNowAction(): Promise<ActionResult> {
  const session = await requireSession();
  let out = { fetched: 0, created: 0, linkedByName: 0 };
  const res = await run(async () => {
    authorize(session, "settings:manage");
    const { applyBookings, runSetmoreSync, setmoreConfigured, setmoreRestClient, dbTokenStore } = await import("@/server/integrations/setmore");
    const { systemCtx } = await import("@/db/client");
    if (!setmoreConfigured()) throw new LeadError("Setmore isn't connected (SETMORE_REFRESH_TOKEN missing)");
    try {
      const sm = await runSetmoreSync(session.orgId, setmoreRestClient(process.env.SETMORE_REFRESH_TOKEN!.trim(), fetch, dbTokenStore(session.orgId)));
      const b = await applyBookings(systemCtx(session.orgId));
      out = { fetched: sm.fetched ?? 0, created: b.created, linkedByName: b.linkedByName };
    } catch (e) {
      // the sync already recorded the error for the panel; show the same plain message here
      throw new LeadError((e as Error).message);
    }
  });
  revalidatePath("/leads");
  if (!res.ok) return res;
  return { ok: true, data: out, message: `Synced: ${out.fetched} booking${out.fetched === 1 ? "" : "s"} read${out.created ? `, ${out.created} new lead${out.created === 1 ? "" : "s"}` : ""}` };
}

/** Owners: this contact is a planner/partner, not a lead (by email, or the whole company domain). */
export async function markPlannerAction(input: { leadId?: string; appointmentId?: string; scope: "email" | "domain" }): Promise<ActionResult> {
  const session = await requireSession();
  let out = { entry: "", archived: 0 };
  const res = await run(async () => {
    authorize(session, "settings:manage");
    const v = z
      .object({ leadId: z.string().uuid().optional(), appointmentId: z.string().uuid().optional(), scope: z.enum(["email", "domain"]) })
      .refine((x) => x.leadId || x.appointmentId, "Nothing to mark")
      .parse(input);
    const ctx = ctxFor(session);
    const { email, leadId } = await withCtx(ctx, async (tx) => {
      if (v.appointmentId) {
        const [a] = await tx.select().from(appointments).where(eq(appointments.id, v.appointmentId));
        if (!a) throw new LeadError("Booking not found");
        return { email: a.emailNormalized ?? a.email, leadId: a.leadId };
      }
      const [l] = await tx.select({ email: leads.emailNormalized }).from(leads).where(eq(leads.id, v.leadId!));
      if (!l) throw new LeadError("Lead not found");
      return { email: l.email, leadId: v.leadId! };
    });
    if (!email) throw new LeadError("This contact has no email address");
    const { markPlanner } = await import("@/server/integrations/setmore");
    out = await markPlanner(ctx, { email, scope: v.scope, leadId });
  });
  if (!res.ok) return res;
  revalidatePath("/leads");
  revalidatePath("/settings");
  revalidatePath("/");
  return { ok: true, data: out, message: `${out.entry} added to planners & partners${out.archived ? `; ${out.archived} lead${out.archived === 1 ? "" : "s"} archived` : ""}` };
}

/** Owners: bring an archived lead back (e.g. marked as a planner by mistake). */
export async function restoreLeadAction(leadId: string): Promise<ActionResult> {
  const session = await requireSession();
  const res = await run(async () => {
    authorize(session, "settings:manage");
    const id = z.string().uuid().parse(leadId);
    const ctx = ctxFor(session);
    await withCtx(ctx, (tx) => updateLead(tx, ctx, id, { archivedAt: null }, { allowReadOnly: true, payload: { via: "restore" } }));
  });
  if (res.ok) {
    revalidatePath(`/leads/${leadId}`);
    revalidatePath("/leads");
  }
  return res.ok ? { ok: true, message: "Lead restored" } : res;
}

/* ----------------------------- SMS (one-tap from the office phone) ---------------------------- */

/**
 * "Mark as sent": logs the text on the lead (counts as contact: New → Contacted, closes follow-ups
 * due now) and, if nothing is planned next, sets the default follow-up for its stage.
 * Re-checks eligibility so an opted-out or out-of-consent lead can't be logged as texted.
 */
export async function logTextAction(leadId: string, body: string, purpose: Purpose = "reminder"): Promise<ActionResult> {
  const session = await requireSession();
  const res = await run(async () => {
    authorize(session, "leads:write");
    const id = z.string().uuid().parse(leadId);
    const text = z.string().trim().min(1, "The message is empty").max(1000).parse(body);
    const ctx = ctxFor(session);
    await withCtx(ctx, async (tx) => {
      const s = await getSettings(tx, ctx.orgId);
      const [l] = await tx.select().from(leads).where(eq(leads.id, id));
      if (!l) throw new LeadError("Lead not found");
      const p = z.enum(PURPOSES).parse(purpose);
      const { messageEligibility } = await import("@/server/playbook");
      // the min-days gap is a guide for the queue; a person sending by hand may override it
      const e = messageEligibility(l, p, "text", s, new Date(), null, false);
      if (!e.ok) throw new LeadError(e.reason);
      const { lead } = await logActivity(tx, ctx, id, { kind: "text", direction: "outbound", summary: text }, new Date(), { extraPayload: { purpose: p } });
      if (!lead.nextFollowUpAt && !["won", "lost", "unqualified", "not_reachable"].includes(lead.status)) {
        await setFollowUp(tx, ctx, id, { dueAt: suggestNextFollowUp(lead.status, new Date(), s.followUps), note: "After text reminder" });
      }
    });
  });
  if (res.ok) {
    revalidatePath(`/leads/${leadId}`);
    revalidatePath("/reminders");
    revalidatePath("/follow-ups");
  }
  return res.ok ? { ok: true, message: "Text logged" } : res;
}

/** They replied STOP (or asked by phone): never text again. Reversible by an owner/manager if they opt back in. */
export async function setSmsOptOutAction(leadId: string, optOut: boolean): Promise<ActionResult> {
  const session = await requireSession();
  const res = await run(async () => {
    authorize(session, "leads:write");
    const id = z.string().uuid().parse(leadId);
    const ctx = ctxFor(session);
    await withCtx(ctx, (tx) => updateLead(tx, ctx, id, { smsOptOutAt: optOut ? new Date() : null }));
  });
  if (res.ok) {
    revalidatePath(`/leads/${leadId}`);
    revalidatePath("/reminders");
  }
  return res.ok ? { ok: true, message: optOut ? "Won't be texted again" : "Texts allowed again" } : res;
}

/* ----------------------------- reminder emails (reviewed, sent by a person) ---------------------------- */

/** Send the reviewed email from info@ to the lead, save a copy in Sent, log it. Never automatic. */
export async function sendReminderEmailAction(leadId: string, subject: string, body: string, purpose: Purpose = "reminder", inReplyTo: string | null = null): Promise<ActionResult> {
  const session = await requireSession();
  let savedToSent = true;
  const res = await run(async () => {
    authorize(session, "leads:write");
    const v = z
      .object({ leadId: z.string().uuid(), subject: z.string().trim().min(1, "Add a subject").max(200), body: z.string().trim().min(1, "The email is empty").max(5000), purpose: z.enum(PURPOSES), inReplyTo: z.string().max(500).nullable() })
      .parse({ leadId, subject, body, purpose, inReplyTo });
    const { emailRemindersConfigured, sendReminderEmail, smtpTransport } = await import("@/server/email-reminders");
    if (!emailRemindersConfigured()) throw new LeadError("The info@ mailbox isn't connected (Vercel: MAILBOX_IMAP_USER / MAILBOX_IMAP_PASSWORD)");
    try {
      savedToSent = (await sendReminderEmail(ctxFor(session), v, await smtpTransport())).savedToSent;
    } catch (e) {
      if (e instanceof LeadError) throw e;
      console.error("[reminder email] send failed", e);
      throw new LeadError(`Couldn't send: ${(e as Error).message}`);
    }
  });
  if (res.ok) {
    revalidatePath(`/leads/${leadId}`);
    revalidatePath("/reminders");
    revalidatePath("/follow-ups");
  }
  return res.ok ? { ok: true, message: savedToSent ? "Email sent" : "Email sent (couldn't save a copy in Sent)" } : res;
}

/** Unsubscribed by hand (they asked by phone or reply). Reversible only if they ask to hear from us again. */
export async function setEmailOptOutAction(leadId: string, optOut: boolean): Promise<ActionResult> {
  const session = await requireSession();
  const res = await run(async () => {
    authorize(session, "leads:write");
    const id = z.string().uuid().parse(leadId);
    const ctx = ctxFor(session);
    await withCtx(ctx, (tx) => updateLead(tx, ctx, id, { emailOptOutAt: optOut ? new Date() : null }));
  });
  if (res.ok) {
    revalidatePath(`/leads/${leadId}`);
    revalidatePath("/reminders");
  }
  return res.ok ? { ok: true, message: optOut ? "Won't be emailed again" : "Emails allowed again" } : res;
}


/**
 * Copilot one-click update. The server rebuilds the lead's Copilot list and applies the suggestion with this id only
 * if it is still offered, through the same paths as the buttons (updateLead / setFollowUp). Nothing is sent.
 */
export async function applyCopilotAction(leadId: string, suggestionId: string): Promise<ActionResult> {
  const session = await requireSession();
  const ctx = ctxFor(session);
  const res = await run(async () => {
    authorize(session, "leads:write");
    const id = z.string().uuid().parse(leadId);
    const sid = z.string().max(40).parse(suggestionId);
    return withCtx(ctx, (tx) => applyCopilot(tx, ctx, id, sid, new Date()));
  });
  revalidatePath(`/leads/${leadId}`);
  revalidatePath("/leads");
  return res;
}


/** Tick or untick a stage exit item on a lead (Pipeline card, Copilot). */
export async function setStageCheckAction(leadId: string, item: string, done: boolean): Promise<ActionResult> {
  const session = await requireSession();
  const ctx = ctxFor(session);
  const res = await run(async () => {
    authorize(session, "leads:write");
    const c = await withCtx(ctx, (tx) => setCheck(tx, ctx, z.string().uuid().parse(leadId), z.string().trim().min(1).max(120).parse(item), z.boolean().parse(done)));
    return { ok: true, message: done ? "Ticked" : "Unticked", data: { open: c.open.length, total: c.items.length } };
  });
  revalidatePath("/pipeline");
  revalidatePath(`/leads/${leadId}`);
  return res;
}
