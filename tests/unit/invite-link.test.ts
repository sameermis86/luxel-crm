import { describe, it, expect, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { sendAccountLink } from "@/server/invite";

process.env.MAILBOX_IMAP_USER ||= "info@luxeldecor.com";

describe("account links", () => {
  it("someone invited before who never finished gets a working link instead of an error", async () => {
    const calls: string[] = [];
    const admin = { auth: { admin: { generateLink: async ({ type }: { type: string }) => {
      calls.push(type);
      return type === "invite"
        ? { data: null, error: { message: "A user with this email address has already been registered" } }
        : { data: { properties: { hashed_token: "tok" } }, error: null };
    } } } };
    const sent: { text: string }[] = [];
    await sendAccountLink(admin as never, { send: async (m: { text: string }) => { sent.push(m); return { messageId: "x", raw: Buffer.from("") }; } } as never,
      { kind: "invite", email: "person@example.com", name: "Pat", invitedBy: "Sameer", senderName: "Luxel" });
    expect(calls).toEqual(["invite", "recovery"]);
    expect(sent[0].text).toContain("type=recovery");
  });

  it("other errors still surface", async () => {
    const admin = { auth: { admin: { generateLink: async () => ({ data: null, error: { message: "rate limit" } }) } } };
    await expect(sendAccountLink(admin as never, { send: async () => ({ messageId: "x", raw: Buffer.from("") }) } as never,
      { kind: "invite", email: "p@example.com", name: "P", invitedBy: "S", senderName: "L" })).rejects.toThrow(/rate limit/);
  });
});
