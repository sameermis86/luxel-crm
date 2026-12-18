import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

const Body = z.object({ email: z.string().trim().email().max(320) });

/**
 * "Forgot password?" from the sign-in page. Always answers the same way (no hint of who has an account);
 * failures are logged for us, not shown.
 */
export async function POST(req: NextRequest) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Enter a valid email address." }, { status: 400 });
  try {
    const { resolveOrgId } = await import("@/server/org");
    const { supabaseAdmin } = await import("@/server/supabase");
    const { emailRemindersConfigured, smtpTransport } = await import("@/server/email-reminders");
    const { getSettings } = await import("@/server/settings");
    const { withCtx, systemCtx } = await import("@/db/client");
    const { requestPasswordReset } = await import("@/server/password-reset");
    const orgId = await resolveOrgId();
    const admin = await supabaseAdmin();
    if (!orgId || !admin || !emailRemindersConfigured()) {
      console.error("[forgot] not configured", { org: !!orgId, admin: !!admin, mailbox: emailRemindersConfigured() });
    } else {
      const settings = await withCtx(systemCtx(orgId), (tx) => getSettings(tx, orgId));
      const outcome = await requestPasswordReset(orgId, parsed.data.email, { admin: admin as never, transport: await smtpTransport(), senderName: settings.sms.senderName });
      console.info("[forgot]", outcome);
    }
  } catch (e) {
    console.error("[forgot] failed", e);
  }
  return NextResponse.json({ ok: true });
}
