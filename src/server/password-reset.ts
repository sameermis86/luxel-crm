import "server-only";
import { and, eq, gte, sql } from "drizzle-orm";
import { withCtx, systemCtx } from "@/db/client";
import { auditLog, users } from "@/db/schema";
import { audit } from "./audit";
import type { MailTransport } from "./email-reminders";
import type { sendAccountLink as SendAccountLink } from "./invite";

/** At most this many self-service reset emails per person in RESET_WINDOW_MIN minutes. */
export const RESET_MAX_PER_WINDOW = 3;
export const RESET_WINDOW_MIN = 15;

type Admin = Parameters<typeof SendAccountLink>[0];
export type ResetOutcome = "sent" | "unknown" | "inactive" | "throttled";

/**
 * "Forgot password?" on the sign-in page. Sends the same one-time link as an owner-sent reset (from info@, via
 * /api/auth/confirm, works on any device), never Supabase's own email. The caller always shows the same
 * message whatever happens, so the form doesn't reveal who has an account. Every request is audited.
 */
export async function requestPasswordReset(
  orgId: string,
  email: string,
  deps: { admin: Admin; transport: MailTransport; senderName: string; send?: typeof SendAccountLink; now?: Date },
): Promise<ResetOutcome> {
  const sys = systemCtx(orgId);
  const addr = email.trim().toLowerCase();
  const [u] = await withCtx(sys, (tx) => tx.select().from(users).where(and(eq(users.orgId, orgId), sql`lower(${users.email}) = ${addr}`)));
  if (!u) {
    await withCtx(sys, (tx) => audit(tx, sys, "auth.password_reset_requested", null, { outcome: "unknown" }));
    return "unknown";
  }
  const target = `user:${u.id}`;
  if (!u.active) {
    await withCtx(sys, (tx) => audit(tx, sys, "auth.password_reset_requested", target, { outcome: "inactive" }));
    return "inactive";
  }
  const since = new Date((deps.now ?? new Date()).getTime() - RESET_WINDOW_MIN * 60_000);
  const [{ n }] = await withCtx(sys, (tx) =>
    tx
      .select({ n: sql<number>`count(*)::int` })
      .from(auditLog)
      .where(and(eq(auditLog.orgId, orgId), eq(auditLog.action, "auth.password_reset_requested"), eq(auditLog.target, target), gte(auditLog.at, since), sql`${auditLog.metadata}->>'outcome' = 'sent'`)),
  );
  if (n >= RESET_MAX_PER_WINDOW) {
    await withCtx(sys, (tx) => audit(tx, sys, "auth.password_reset_requested", target, { outcome: "throttled" }));
    return "throttled";
  }
  const send = deps.send ?? (await import("./invite")).sendAccountLink;
  await send(deps.admin, deps.transport, {
    kind: u.authUserId ? "recovery" : "invite",
    email: u.email,
    name: u.name,
    invitedBy: u.name,
    senderName: deps.senderName,
    self: true,
  });
  await withCtx(sys, (tx) => audit(tx, sys, "auth.password_reset_requested", target, { outcome: "sent" }));
  return "sent";
}
