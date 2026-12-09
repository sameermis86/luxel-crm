"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { withCtx } from "@/db/client";
import { requireSession, ctxFor, authorize, ForbiddenError } from "@/server/auth";
import { saveVenueNotes } from "@/server/venues";

const opt = z.string().trim().max(2000).nullable().transform((v) => v || null);
const schema = z.object({ key: z.string().min(3).max(200), name: z.string().trim().min(1).max(200), address: opt, contact: opt, loadIn: opt, notes: opt });

export async function saveVenueNotesAction(input: z.input<typeof schema>): Promise<{ ok: true } | { ok: false; error: string }> {
  const session = await requireSession();
  try {
    authorize(session, "leads:write");
    const v = schema.parse(input);
    const ctx = ctxFor(session);
    await withCtx(ctx, (tx) => saveVenueNotes(tx, ctx, v));
    revalidatePath(`/venues/${encodeURIComponent(v.key)}`);
    return { ok: true };
  } catch (e) {
    if (e instanceof ForbiddenError) return { ok: false, error: e.message };
    if (e instanceof z.ZodError) return { ok: false, error: "Check the fields (too long?)" };
    console.error(e);
    return { ok: false, error: "Couldn't save" };
  }
}
