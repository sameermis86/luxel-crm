import { describe, it, expect, vi } from "vitest";
vi.mock("server-only", () => ({}));
const verifyOtp = vi.fn();
vi.mock("@/server/supabase", () => ({ createSupabaseServer: async () => ({ auth: { verifyOtp, getUser: async () => ({ data: { user: null } }) } }) }));
vi.mock("@/server/session-start", () => ({ startSession: vi.fn(async () => ({ ok: true, next: "/" })) }));
import { NextRequest } from "next/server";
import { GET, POST } from "@/app/api/auth/confirm/route";

const get = (q: string) => GET(new NextRequest(`https://crm.example/api/auth/confirm?${q}`));
const post = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return POST(new NextRequest("https://crm.example/api/auth/confirm", { method: "POST", body: fd }));
};

describe("invite / reset links", () => {
  it("GET never uses the one-time token (mail scanners open links): it shows the Continue page", async () => {
    const r = await get("token_hash=abc&type=recovery&next=/account/password");
    const to = new URL(r.headers.get("location")!);
    expect(to.pathname).toBe("/login/continue");
    expect(to.searchParams.get("token_hash")).toBe("abc");
    expect(to.searchParams.get("type")).toBe("recovery");
    expect(to.searchParams.get("next")).toBe("/account/password");
    expect(verifyOtp).not.toHaveBeenCalled();
  });

  it("GET keeps `next` on this site and rejects incomplete links", async () => {
    expect(new URL((await get("token_hash=abc&type=invite&next=//evil.example")).headers.get("location")!).searchParams.get("next")).toBe("/account/password");
    expect((await get("type=recovery")).headers.get("location")).toBe("https://crm.example/login?reason=link");
    expect((await get("token_hash=abc&type=magiclink")).headers.get("location")).toBe("https://crm.example/login?reason=link");
  });

  it("POST (the person's click) verifies the token and opens Set your password", async () => {
    verifyOtp.mockResolvedValueOnce({ error: null });
    const r = await post({ token_hash: "abc", type: "recovery", next: "/account/password" });
    expect(verifyOtp).toHaveBeenCalledWith({ token_hash: "abc", type: "recovery" });
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe("https://crm.example/account/password");
  });

  it("POST with a used or expired token goes to sign-in with the explanation", async () => {
    verifyOtp.mockResolvedValueOnce({ error: { status: 403, code: "otp_expired", message: "expired" } });
    const r = await post({ token_hash: "abc", type: "recovery" });
    expect(r.headers.get("location")).toBe("https://crm.example/login?reason=link");
  });
});
