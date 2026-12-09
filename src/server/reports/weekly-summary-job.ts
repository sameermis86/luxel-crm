import { and, eq } from "drizzle-orm";
import { withCtx, systemCtx } from "@/db/client";
import { integrationState, users } from "@/db/schema";
import { addDaysToDate, dateInTz } from "@/lib/dates";
import { renderWeeklySummary } from "@/lib/weekly-summary";
import { weeklySales } from "./weekly-sales";
import { audit } from "@/server/audit";
import type { MailTransport } from "@/server/email-reminders";

const KEY = "weekly_summary";

/** Monday of last full week (Toronto), and whether it's Monday 8:00+ Toronto now. */
export function weeklySummaryTiming(now = new Date()) {
  const today = dateInTz(now);
  const dow = (new Date(today + "T12:00:00Z").getUTCDay() + 6) % 7; // Monday = 0
  const hour = Number(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", hour: "numeric", hourCycle: "h23" }).format(now));
  return { weekStart: addDaysToDate(today, -dow - 7), due: dow === 0 && hour >= 8 };
}

export async function buildWeeklySummary(orgId: string, weekStart: string, now = new Date()) {
  const report = await withCtx(systemCtx(orgId), (tx) => weeklySales(tx, weekStart, now));
  return { report, ...renderWeeklySummary(report) };
}

/**
 * Email the summary for last week to the active owners, once per week (Monday from 8:00 Toronto).
 * `force` sends even if it isn't Monday or was already sent. Audited.
 */
export async function sendWeeklySummary(orgId: string, transport: MailTransport, opts: { now?: Date; force?: boolean } = {}) {
  const now = opts.now ?? new Date();
  const { weekStart, due } = weeklySummaryTiming(now);
  const ctx = systemCtx(orgId);
  const [row] = await withCtx(ctx, (tx) => tx.select().from(integrationState).where(and(eq(integrationState.orgId, orgId), eq(integrationState.key, KEY))));
  const sentFor = (row?.value as { weekStart?: string } | undefined)?.weekStart;
  if (!opts.force && (!due || sentFor === weekStart)) return { sent: false as const, weekStart };

  const owners = await withCtx(ctx, (tx) => tx.select({ email: users.email }).from(users).where(and(eq(users.role, "owner"), eq(users.active, true))));
  if (!owners.length) return { sent: false as const, weekStart };
  const { subject, text } = await buildWeeklySummary(orgId, weekStart, now);
  const from = process.env.MAILBOX_IMAP_USER!.trim();
  for (const o of owners) await transport.send({ from: `"Luxel app" <${from}>`, to: o.email, subject, text });
  const value = { weekStart, sentAt: now.toISOString(), recipients: owners.length };
  await withCtx(ctx, async (tx) => {
    await tx.insert(integrationState).values({ orgId, key: KEY, value, updatedAt: now }).onConflictDoUpdate({ target: [integrationState.orgId, integrationState.key], set: { value, updatedAt: now } });
    await audit(tx, ctx, "report.weekly_sales_sent", null, { weekStart, recipients: owners.length });
  });
  return { sent: true as const, weekStart, recipients: owners.length };
}
