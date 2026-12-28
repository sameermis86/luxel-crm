import { eq } from "drizzle-orm";
import { moveLateFollowUps, updateLead } from "@/server/leads/service";
import { leads } from "@/db/schema";
import type { Ctx, Tx } from "@/db/client";
import { getSettings } from "@/server/settings";
import { contactFacts, dateCheck } from "@/server/playbook";
import { nextStep } from "@/lib/playbook";
import { copilot, type Copilot } from "@/lib/copilot";
import { suggestNextFollowUp } from "@/lib/business-hours";
import { dateInTz } from "@/lib/dates";

/** A lead's Copilot, from the same facts the lead page shows (next step, contact history, date load, settings). */
export async function copilotFor(tx: Tx, ctx: Ctx, leadId: string, now: Date): Promise<Copilot | null> {
  const [lead] = await tx.select().from(leads).where(eq(leads.id, leadId));
  if (!lead || lead.duplicateOfId || lead.archivedAt) return null;
  const s = await getSettings(tx, ctx.orgId);
  const facts = (await contactFacts(tx, [leadId], now)).get(leadId)!;
  const check = lead.eventDate ? await dateCheck(tx, lead.eventDate, leadId, s.playbook.maxEventsPerDay) : null;
  const step = nextStep(lead, facts, now, dateInTz(now));
  const booked = check ? check.sameDay.filter((i) => i.kind === "booked").length : 0;
  return copilot(lead, facts, step, check ? { busy: check.busy, booked } : null, now, {
    staleContactDays: s.followUps.staleContactDays,
    suggestedFollowUp: suggestNextFollowUp(lead.status, now, s.followUps),
  });
}

/** Apply one Copilot suggestion, only if it is still offered for this lead now. Same paths as the buttons. */
export async function applyCopilot(tx: Tx, ctx: Ctx, leadId: string, suggestionId: string, now: Date): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  const pack = await copilotFor(tx, ctx, leadId, now);
  if (!pack) return { ok: false, error: "Lead not found." };
  const s = pack.suggestions.find((x) => x.id === suggestionId);
  if (!s) return { ok: false, error: "That suggestion no longer applies. Refresh the page." };
  if (s.action.kind === "follow_up") {
    await moveLateFollowUps(tx, ctx, leadId, new Date(s.action.dueAt), now, "Set from Copilot");
  } else {
    const patch: Record<string, unknown> = { status: s.action.status };
    if (s.action.lostReason) patch.lostReason = s.action.lostReason;
    await updateLead(tx, ctx, leadId, patch as never);
  }
  return { ok: true, message: `${s.title}: done` };
}
