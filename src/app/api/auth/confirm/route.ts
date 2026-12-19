import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServer } from "@/server/supabase";
import { startSession } from "@/server/session-start";
import { PWLINK_COOKIE, pwLinkCookieOptions, signPwLink } from "@/lib/session-cookie";

const safeNext = (v: string | null | undefined) => (v && /^\/(?!\/)[\w\-/?=&.]*$/.test(v) ? v : "/account/password");
const linkType = (v: unknown) => (v === "invite" || v === "recovery" ? v : null);

/**
 * Links from invite / password-reset emails: ?token_hash=…&type=invite|recovery&next=/account/password.
 * GET does NOT use the one-time token: mail scanners open links to check them and would burn it. It sends the person
 * to /login/continue, whose button POSTs here; the POST verifies the token (signs them in), starts our session and
 * opens "Set your password".
 */
export async function GET(req: NextRequest) {
  const tokenHash = req.nextUrl.searchParams.get("token_hash");
  const type = linkType(req.nextUrl.searchParams.get("type"));
  if (!tokenHash || !type) return NextResponse.redirect(new URL("/login?reason=link", req.url));
  const url = new URL("/login/continue", req.url);
  url.searchParams.set("token_hash", tokenHash);
  url.searchParams.set("type", type);
  url.searchParams.set("next", safeNext(req.nextUrl.searchParams.get("next")));
  return NextResponse.redirect(url);
}

export async function POST(req: NextRequest) {
  const fd = await req.formData().catch(() => null);
  const tokenHash = fd?.get("token_hash");
  const type = linkType(fd?.get("type"));
  const next = safeNext(typeof fd?.get("next") === "string" ? (fd!.get("next") as string) : null);
  const to = (path: string) => NextResponse.redirect(new URL(path, req.url), 303);
  if (typeof tokenHash !== "string" || !tokenHash || !type) return to("/login?reason=link");
  const supabase = await createSupabaseServer();
  const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
  if (error) {
    console.warn("[auth/confirm] link rejected", { type, status: error.status, code: (error as { code?: string }).code ?? null });
    return to("/login?reason=link");
  }
  const r = await startSession("link");
  if (!r.ok) return to("/login?reason=not_member");
  const { data } = await supabase.auth.getUser();
  const res = to(next);
  // for the next 30 minutes this browser may set a password without the current one (they may not have one yet)
  if (data.user) res.cookies.set(PWLINK_COOKIE, await signPwLink(data.user.id), pwLinkCookieOptions);
  return res;
}
