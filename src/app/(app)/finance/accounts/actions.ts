"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireSession, ctxFor, authorize, ForbiddenError } from "@/server/auth";
import { addLedgerLines, finishLedgerImport, startLedgerImport } from "@/server/ledger";

type R<T> = { ok: true; data: T } | { ok: false; error: string };

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const money = z.number().finite().min(0).max(1e10);

async function run<T>(fn: (ctx: ReturnType<typeof ctxFor>) => Promise<T>): Promise<R<T>> {
  const session = await requireSession();
  try {
    authorize(session, "finance:manage");
    return { ok: true, data: await fn(ctxFor(session)) };
  } catch (e) {
    if (e instanceof ForbiddenError) return { ok: false, error: e.message };
    if (e instanceof z.ZodError) return { ok: false, error: "That file couldn't be read (too large or unexpected format)" };
    console.error(e);
    return { ok: false, error: e instanceof Error && /start again|No lines/.test(e.message) ? e.message : "Couldn't upload" };
  }
}

const startSchema = z.object({
  filename: z.string().max(200).nullable(),
  format: z.enum(["general_ledger", "transactions"]),
  from: day,
  to: day,
  amountOnly: z.boolean(),
  openings: z.record(z.string().max(200), z.number().finite()).refine((o) => Object.keys(o).length <= 2000),
});
/** Wave transactions upload, step 1 of 3 (Finance: manage). */
export async function startLedgerImportAction(input: z.input<typeof startSchema>) {
  return run(async (ctx) => {
    const v = startSchema.parse(input);
    if (v.from > v.to) throw new z.ZodError([]);
    return startLedgerImport(ctx, v);
  });
}

const lineSchema = z.object({
  day,
  account: z.string().min(1).max(200),
  description: z.string().max(200).nullable(),
  debit: money,
  credit: money,
  txn: z.string().max(100).nullable(),
  accountType: z.string().max(200).nullable(),
});
const chunkSchema = z.object({ importId: z.string().uuid(), lines: z.array(lineSchema).min(1).max(3000) });
/** Step 2: a chunk of lines (the browser sends the file in pieces). */
export async function addLedgerLinesAction(input: z.input<typeof chunkSchema>) {
  return run(async (ctx) => {
    const v = chunkSchema.parse(input);
    return addLedgerLines(ctx, v.importId, v.lines);
  });
}

/** Step 3: replace older lines for the same dates and make the upload live. */
export async function finishLedgerImportAction(importId: string) {
  return run(async (ctx) => {
    const out = await finishLedgerImport(ctx, z.string().uuid().parse(importId));
    revalidatePath("/finance/accounts");
    return out;
  });
}
