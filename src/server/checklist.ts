import { and, eq, inArray } from "drizzle-orm";
import { leads, stageChecks } from "@/db/schema";
import type { Ctx, Tx } from "@/db/client";
import { LeadError, writeEvents } from "@/server/leads/service";
import { getSettings } from "@/server/settings";
import { checklistFor, isChecklistStage, isForward, type ChecklistState } from "@/lib/checklist";
import type { Status } from "@/db/schema";

/** Ticked items per lead at each lead's current stage. */
export async function ticksFor(tx: Tx, leadIds: string[]): Promise<Map<string, { stage: string; item: string }[]>> {
  const out = new Map<string, { stage: string; item: string }[]>();
  if (!leadIds.length) return out;
  const rows = await tx.select({ leadId: stageChecks.leadId, stage: stageChecks.stage, item: stageChecks.item }).from(stageChecks).where(inArray(stageChecks.leadId, leadIds));
  for (const r of rows) out.set(r.leadId, [...(out.get(r.leadId) ?? []), { stage: r.stage, item: r.item }]);
  return out;
}

/** The current-stage checklist for many leads at once. */
export async function checklistsFor(tx: Tx, items: Parameters<typeof checklistFor>[1], list: { id: string; status: Parameters<typeof checklistFor>[0] }[]): Promise<Map<string, ChecklistState>> {
  const ticks = await ticksFor(tx, list.map((l) => l.id));
  const out = new Map<string, ChecklistState>();
  for (const l of list) {
    const c = checklistFor(l.status, items, (ticks.get(l.id) ?? []).filter((t) => t.stage === l.status).map((t) => t.item));
    if (c) out.set(l.id, c);
  }
  return out;
}

/** Tick or untick one exit item for the lead's current stage. Only items in Settings for that stage are accepted. Logged. */
export async function setCheck(tx: Tx, ctx: Ctx, leadId: string, item: string, done: boolean): Promise<ChecklistState> {
  const [lead] = await tx.select({ id: leads.id, status: leads.status, duplicateOfId: leads.duplicateOfId, archivedAt: leads.archivedAt }).from(leads).where(eq(leads.id, leadId));
  if (!lead || lead.duplicateOfId || lead.archivedAt) throw new LeadError("This lead can't be changed.");
  if (!isChecklistStage(lead.status)) throw new LeadError("This stage has no checklist.");
  const s = await getSettings(tx, ctx.orgId);
  if (!s.playbook.stageChecklist[lead.status].includes(item)) throw new LeadError("That item isn't on this stage's checklist.");
  const where = and(eq(stageChecks.leadId, leadId), eq(stageChecks.stage, lead.status), eq(stageChecks.item, item));
  const [had] = await tx.select({ id: stageChecks.id }).from(stageChecks).where(where);
  if (done && !had) await tx.insert(stageChecks).values({ orgId: ctx.orgId, leadId, stage: lead.status, item, checkedBy: ctx.userId ?? null });
  if (!done && had) await tx.delete(stageChecks).where(where);
  if (done !== !!had) await writeEvents(tx, ctx, leadId, [{ type: "checklist_ticked", newValue: done ? "done" : "not done", payload: { stage: lead.status, item } }]);
  return (await checklistsFor(tx, s.playbook.stageChecklist, [lead])).get(leadId)!;
}

/** Exit items still open when a person moves a lead forward to `to` (empty when nothing is open or the move isn't forward). */
export async function checklistGate(tx: Tx, ctx: Ctx, leadId: string, to: Status): Promise<string[]> {
  const [lead] = await tx.select({ id: leads.id, status: leads.status }).from(leads).where(eq(leads.id, leadId));
  if (!lead || !isForward(lead.status, to)) return [];
  const s = await getSettings(tx, ctx.orgId);
  return (await checklistsFor(tx, s.playbook.stageChecklist, [lead])).get(leadId)?.open ?? [];
}
