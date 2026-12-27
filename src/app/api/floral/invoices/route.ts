import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { resolveOrgId } from "@/server/org";
import { systemCtx, withCtx } from "@/db/client";
import { invoiceSyncSchema } from "@/lib/floral";
import { applyInvoiceSync } from "@/server/floral";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_BYTES = 3_000_000;

/**
 * Receives fresh-flower pieces read from the invoices folder in OneDrive (scripts/floral-from-invoices.py) by the scheduled sync
 * session. Same key as the orders sync: header `x-luxel-sync-token` = ORDERS_SYNC_TOKEN.
 */
export async function POST(req: NextRequest) {
  const secret = process.env.ORDERS_SYNC_TOKEN ?? "";
  const got = req.headers.get("x-luxel-sync-token") ?? "";
  if (!(secret.length >= 32 && got.length === secret.length && timingSafeEqual(Buffer.from(got), Buffer.from(secret)))) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const raw = await req.text();
  if (raw.length > MAX_BYTES) return NextResponse.json({ error: "too large" }, { status: 413 });
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return NextResponse.json({ error: "invalid json" }, { status: 400 }); }
  const parsed = invoiceSyncSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "invalid", issues: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`) }, { status: 400 });
  const orgId = await resolveOrgId();
  if (!orgId) return NextResponse.json({ error: "org not found" }, { status: 500 });
  const ctx = systemCtx(orgId);
  const r = await withCtx(ctx, (tx) => applyInvoiceSync(tx, ctx, parsed.data));
  return NextResponse.json({ ok: true, ...r });
}
