import { describe, it, expect, beforeAll, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { and, eq } from "drizzle-orm";
import { withCtx } from "@/db/client";
import { auditLog } from "@/db/schema";
import { requestPasswordReset, RESET_MAX_PER_WINDOW } from "@/server/password-reset";
import { sendAccountLink } from "@/server/invite";
import { freshOrg, addUser, ownerSql } from "../helpers";

process.env.MAILBOX_IMAP_USER ||= "info@luxeldecor.com";
process.env.APP_URL ||= "https://luxel-crm.vercel.app";

function fakes() {
  const sent: { to: string; subject: string; text: string }[] = [];
  const transport = { send: async (m: { to: string; subject: string; text: string }) => { sent.push(m); } } as never;
  const admin = { auth: { admin: { generateLink: async () => ({ data: { properties: { hashed_token: "tok123" } }, error: null }) } } };
  return { sent, transport, admin };
}

describe("self-service password reset", () => {
  let o: Awaited<ReturnType<typeof freshOrg>>;
  beforeAll(async () => {
    o = await freshOrg();
  });

  it("emails an active member a one-time link from the app (works on any device) and audits it", async () => {
    const f = fakes();
    const u = await addUser(o.orgId, "Resetter", "staff");
    const db = ownerSql();
    await db`update users set auth_user_id = gen_random_uuid() where id = ${u.id}`; // has a login already
    await db.end();
    const r = await requestPasswordReset(o.orgId, "  RESETTER@luxeldecor.com ", { admin: f.admin, transport: f.transport, senderName: "Luxel", send: sendAccountLink });
    expect(r).toBe("sent");
    expect(f.sent).toHaveLength(1);
    expect(f.sent[0].to).toBe("resetter@luxeldecor.com");
    expect(f.sent[0].text).toContain("/api/auth/confirm?token_hash=tok123");
    expect(f.sent[0].text).toContain("asked to reset your password");
    const rows = await withCtx(o.sys, (tx) => tx.select().from(auditLog).where(and(eq(auditLog.action, "auth.password_reset_requested"), eq(auditLog.target, `user:${u.id}`))));
    expect(rows.map((x) => (x.metadata as { outcome: string }).outcome)).toEqual(["sent"]);
  });

  it("sends nothing for an unknown or inactive email", async () => {
    const f = fakes();
    expect(await requestPasswordReset(o.orgId, "nobody@example.com", { admin: f.admin, transport: f.transport, senderName: "Luxel", send: sendAccountLink })).toBe("unknown");
    const u = await addUser(o.orgId, "Leaver", "staff");
    const sql = ownerSql();
    await sql`update users set active = false where id = ${u.id}`;
    await sql.end();
    expect(await requestPasswordReset(o.orgId, "leaver@luxeldecor.com", { admin: f.admin, transport: f.transport, senderName: "Luxel", send: sendAccountLink })).toBe("inactive");
    expect(f.sent).toHaveLength(0);
  });

  it(`stops after ${RESET_MAX_PER_WINDOW} emails in the window`, async () => {
    const f = fakes();
    await addUser(o.orgId, "Spammed", "staff");
    const go = () => requestPasswordReset(o.orgId, "spammed@luxeldecor.com", { admin: f.admin, transport: f.transport, senderName: "Luxel", send: sendAccountLink });
    for (let i = 0; i < RESET_MAX_PER_WINDOW; i++) expect(await go()).toBe("sent");
    expect(await go()).toBe("throttled");
    expect(f.sent).toHaveLength(RESET_MAX_PER_WINDOW);
  });
});
