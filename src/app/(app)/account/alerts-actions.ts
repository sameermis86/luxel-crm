"use server";

import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { withCtx } from "@/db/client";
import { pushSubscriptions } from "@/db/schema";
import { requireSession, ctxFor } from "@/server/auth";
import { webPushSender } from "@/server/alerts";
import { audit } from "@/server/audit";

type R = { ok: true; message?: string } | { ok: false; error: string };
const subSchema = z.object({ endpoint: z.string().url().max(1000), p256dh: z.string().min(10).max(200), auth: z.string().min(8).max(100), label: z.string().max(100).nullable() });

/** Turn on new-inquiry alerts for this device (its push subscription). */
export async function saveSubscriptionAction(input: z.input<typeof subSchema>): Promise<R> {
  const s = await requireSession();
  try {
    const v = subSchema.parse(input);
    if (!/^https:\/\//.test(v.endpoint)) return { ok: false, error: "Unexpected push address" };
    const ctx = ctxFor(s);
    await withCtx(ctx, async (tx) => {
      await tx.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, v.endpoint));
      await tx.insert(pushSubscriptions).values({ orgId: ctx.orgId, userId: ctx.userId!, ...v });
      await audit(tx, ctx, "alerts.device_added", null, { label: v.label });
    });
    return { ok: true };
  } catch (e) {
    console.error(e);
    return { ok: false, error: "Couldn't turn on alerts" };
  }
}

export async function removeSubscriptionAction(endpoint: string): Promise<R> {
  const s = await requireSession();
  const ctx = ctxFor(s);
  await withCtx(ctx, async (tx) => {
    await tx.delete(pushSubscriptions).where(and(eq(pushSubscriptions.endpoint, endpoint), eq(pushSubscriptions.userId, ctx.userId!)));
    await audit(tx, ctx, "alerts.device_removed", null, {});
  });
  return { ok: true };
}

/** Send a test alert to all of my devices. */
export async function testAlertAction(): Promise<R> {
  const s = await requireSession();
  const ctx = ctxFor(s);
  const subs = await withCtx(ctx, (tx) => tx.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, ctx.userId!)));
  if (!subs.length) return { ok: false, error: "No device has alerts turned on yet" };
  const push = await webPushSender();
  if (!push) return { ok: false, error: "Alerts aren't configured on the server" };
  let ok = 0;
  for (const sub of subs) {
    try {
      const r = await push.send(sub, { title: "Luxel CRM", body: "Alerts are working. New inquiries will show up like this.", url: "/follow-ups", tag: "test" });
      if (r === "gone") await withCtx(ctx, (tx) => tx.delete(pushSubscriptions).where(eq(pushSubscriptions.id, sub.id)));
      else ok++;
    } catch (e) {
      console.error("[alert test]", (e as Error).message);
    }
  }
  return ok ? { ok: true, message: `Sent to ${ok} device${ok === 1 ? "" : "s"}` } : { ok: false, error: "Couldn't reach your devices; turn alerts off and on again" };
}
