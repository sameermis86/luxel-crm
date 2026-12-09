"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { withCtx } from "@/db/client";
import { LOST_REASONS } from "@/db/schema";
import { requireSession, ctxFor, authorize, ForbiddenError } from "@/server/auth";
import { updateLead, LeadError } from "@/server/leads/service";

/** Fill in why a lost lead was lost (synced losses come without a reason). */
export async function setLostReasonAction(leadId: string, reason: string, detail: string | null): Promise<{ ok: true } | { ok: false; error: string }> {
  const session = await requireSession();
  try {
    authorize(session, "leads:write");
    const v = z.object({ leadId: z.string().uuid(), reason: z.enum(LOST_REASONS), detail: z.string().trim().max(500).nullable() }).parse({ leadId, reason, detail });
    const ctx = ctxFor(session);
    await withCtx(ctx, (tx) => updateLead(tx, ctx, v.leadId, { lostReason: v.reason, lostReasonDetail: v.detail || null }, { payload: { via: "quotes" } }));
    revalidatePath("/quotes");
    revalidatePath("/insights");
    return { ok: true };
  } catch (e) {
    if (e instanceof ForbiddenError || e instanceof LeadError) return { ok: false, error: e.message };
    if (e instanceof z.ZodError) return { ok: false, error: "Choose a reason" };
    console.error(e);
    return { ok: false, error: "Couldn't save" };
  }
}
