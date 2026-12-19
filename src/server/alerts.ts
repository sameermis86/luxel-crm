import { createECDH, hkdfSync } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { systemCtx, withCtx, type Ctx } from "@/db/client";
import { leads, notifications, pushSubscriptions, userAccess, users, type Lead } from "@/db/schema";
import { effectiveAccess, hasLevel } from "@/lib/access";
import { fullName } from "@/lib/format";
import { getSettings } from "./settings";
import { dateCheck } from "./playbook";
import { appUrl } from "./email";
import { emailRemindersConfigured, smtpTransport, type MailTransport } from "./email-reminders";
import type { PriorityInquiry } from "@/lib/wix-sources";

/**
 * Instant new-inquiry alerts: web push to the team's phones/browsers (opt-in per device on My account), and an
 * email from info@ to anyone without a device set up. Internal only: nothing goes to the client.
 */

const b64url = (b: Buffer) => b.toString("base64url");

/**
 * VAPID keys derived from the app's session secret (no extra secret to manage). Changing that secret means
 * every device has to turn alerts on again.
 */
export function vapidKeys(env: Record<string, string | undefined> = process.env): { publicKey: string; privateKey: string } | null {
  const secret = env.SESSION_SECRET || env.CRON_SECRET;
  if (!secret) return null;
  const d = Buffer.from(hkdfSync("sha256", secret, "luxel-vapid", "web-push p256 v1", 32));
  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(d);
  return { publicKey: b64url(ecdh.getPublicKey()), privateKey: b64url(d) };
}

export interface PushPayload { title: string; body: string; url: string; tag?: string }
export interface PushSender { send(sub: { endpoint: string; p256dh: string; auth: string }, payload: PushPayload): Promise<"ok" | "gone"> }

export async function webPushSender(): Promise<PushSender | null> {
  const keys = vapidKeys();
  if (!keys) return null;
  const wp = (await import("web-push")).default;
  wp.setVapidDetails(process.env.APP_URL?.startsWith("https://") ? process.env.APP_URL : "https://luxel-crm.vercel.app", keys.publicKey, keys.privateKey);
  return {
    async send(sub, payload) {
      try {
        await wp.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify(payload), { TTL: 3600, urgency: "high" });
        return "ok";
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) return "gone"; // unsubscribed / expired: drop it
        throw e;
      }
    },
  };
}

/** Who hears about a new inquiry: its owner if assigned, else everyone active with Sales edit who takes leads, else owners. */
export async function alertRecipients(ctx: Ctx, lead: Pick<Lead, "ownerId">) {
  return withCtx(ctx, async (tx) => {
    const people = await tx.select().from(users).where(and(eq(users.orgId, ctx.orgId), eq(users.active, true)));
    const access = await tx.select().from(userAccess).where(inArray(userAccess.userId, people.map((p) => p.id).concat("00000000-0000-0000-0000-000000000000")));
    const canSell = (u: (typeof people)[number]) => hasLevel(effectiveAccess(u.role, Object.fromEntries(access.filter((a) => a.userId === u.id).map((a) => [a.module, a.level]))), "sales", "edit");
    if (lead.ownerId) {
      const o = people.find((p) => p.id === lead.ownerId && canSell(p));
      if (o) return [o];
    }
    const takers = people.filter((p) => p.acceptsLeads && canSell(p));
    return takers.length ? takers : people.filter((p) => p.role === "owner");
  });
}

const fmtDay = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-CA", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** Send the alert for one new lead. Never throws (a failed alert must not fail the intake). */
export async function newInquiryAlert(
  orgId: string,
  leadId: string,
  deps: { push?: PushSender | null; mail?: MailTransport | null; now?: Date } = {},
  opts: { priority?: PriorityInquiry | null; message?: string | null } = {},
) {
  const ctx = systemCtx(orgId);
  const now = deps.now ?? new Date();
  try {
    const { lead, check } = await withCtx(ctx, async (tx) => {
      const [l] = await tx.select().from(leads).where(eq(leads.id, leadId));
      if (!l) return { lead: null, check: null };
      const s = await getSettings(tx, orgId);
      return { lead: l, check: l.eventDate ? await dateCheck(tx, l.eventDate, l.id, s.playbook.maxEventsPerDay) : null };
    });
    if (!lead) return { pushed: 0, emailed: 0 };
    const who = await alertRecipients(ctx, lead);
    const name = fullName(lead) || "New inquiry";
    const what = [lead.eventType === "other" ? "Event" : lead.eventType.replace(/_/g, " "), lead.eventDate ? fmtDay(lead.eventDate) : null, lead.venueName].filter(Boolean).join(" · ");
    const booked = check ? check.sameDay.filter((x) => x.kind === "booked").length : 0;
    const dateLine = check ? (check.busy ? `Busy day: ${booked} events already booked.` : booked ? `${booked} other event(s) booked that day.` : "Date is open.") : "";
    const url = appUrl(`/leads/${lead.id}?msg=first_reply#reminder`);
    // "Reserve my date" from the estimator, or the rental store's "Send inquiry": they want an answer now
    const priority = opts.priority ?? null;
    const label = priority === "reservation" ? "Reservation request" : priority === "rental" ? "Rental inquiry" : "New inquiry";
    const intro =
      priority === "reservation"
        ? "They chose \"Reserve my date\" in the estimator and were offered a consultation booking (Setmore). Call to confirm the date.\n\n"
        : priority === "rental"
          ? "They sent a list of rental items from the website store (no prices were shown) and were offered a consultation booking (Setmore). Confirm the items and the date.\n\n"
          : "";
    const note = opts.message ?? lead.message;
    const payload: PushPayload = { title: `${label}: ${name}`, body: [what, dateLine].filter(Boolean).join("\n"), url, tag: `lead-${lead.id}` };

    const subs = await withCtx(ctx, (tx) => tx.select().from(pushSubscriptions).where(inArray(pushSubscriptions.userId, who.map((u) => u.id).concat("00000000-0000-0000-0000-000000000000"))));
    const push = deps.push === undefined ? await webPushSender() : deps.push;
    let pushed = 0;
    const reached = new Set<string>();
    if (push) {
      for (const sub of subs) {
        try {
          const r = await push.send(sub, payload);
          if (r === "gone") await withCtx(ctx, (tx) => tx.delete(pushSubscriptions).where(eq(pushSubscriptions.id, sub.id)));
          else {
            pushed++;
            reached.add(sub.userId);
            await withCtx(ctx, (tx) => tx.update(pushSubscriptions).set({ lastOkAt: now }).where(eq(pushSubscriptions.id, sub.id)));
          }
        } catch (e) {
          console.error("[alert] push failed", (e as Error).message);
        }
      }
    }
    // in-app bell for everyone alerted; email for anyone a push didn't reach
    if (who.length) {
      await withCtx(ctx, async (tx) => {
        await tx.insert(notifications).values(who.map((u) => ({ orgId, userId: u.id, kind: "new_inquiry", title: `${label}: ${lead.recordId} ${name}`, leadId: lead.id })));
      });
    }
    let emailed = 0;
    const mail = deps.mail === undefined ? (emailRemindersConfigured() ? await smtpTransport() : null) : deps.mail;
    const from = process.env.MAILBOX_IMAP_USER?.trim();
    if (mail && from) {
      // a reservation or rental inquiry is also emailed to people the push reached (Sameer: "send us an email")
      for (const u of who.filter((x) => priority || !reached.has(x.id))) {
        try {
          await mail.send({
            from: `"Luxel CRM" <${from}>`,
            to: u.email,
            subject: `${label}: ${name}${lead.eventDate ? ` (${fmtDay(lead.eventDate)})` : ""}`,
            text: `${intro}${what}\n${dateLine}\n\n${note ? `"${note.slice(0, priority ? 1200 : 400)}"\n\n` : ""}A first reply is drafted for you: ${url}\n\nThe sooner they hear back, the better the odds.`,
          });
          emailed++;
        } catch (e) {
          console.error("[alert] email failed", (e as Error).message);
        }
      }
    }
    return { pushed, emailed, recipients: who.length };
  } catch (e) {
    console.error("[alert] new inquiry alert failed", e);
    return { pushed: 0, emailed: 0, recipients: 0 };
  }
}

