import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { authMode, listDevUsers, DEV_COOKIE, getSession } from "@/server/auth";
import { SupabaseLogin } from "./supabase-login";
import { Logo } from "@/components/shell";

export const dynamic = "force-dynamic";

async function devLogin(formData: FormData) {
  "use server";
  if (authMode() !== "dev") throw new Error("dev login disabled");
  const id = String(formData.get("userId") ?? "");
  const users = await listDevUsers();
  if (!users.some((u) => u.id === id)) throw new Error("unknown user");
  (await cookies()).set(DEV_COOKIE, id, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 30 });
  redirect("/");
}

const REASONS: Record<string, string> = {
  expired: "You were signed out after a while without activity. Sign in again.",
  revoked: "Your session was ended (a password change or \"sign out everywhere\"). Sign in again.",
  signed_out_everywhere: "You've been signed out on every device.",
  signin: "Please sign in.",
  link: "That link has expired or was already used. Use \"Forgot password?\" below to get a new one (it works once, within an hour).",
  not_member: "This email isn't set up for the Luxel app. Ask an owner to add you.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ reason?: string }> }) {
  const s = await getSession();
  if (s && !s.revoked) redirect(s.mfa === "needs_verify" ? "/login/verify" : "/");
  const reason = REASONS[(await searchParams).reason ?? ""];
  const mode = authMode();
  const users = mode === "dev" ? await listDevUsers() : [];
  return (
    <main className="flex min-h-screen items-start justify-center px-6 pt-[12vh] pb-12">
      <div className="w-full max-w-[360px]">
        <Logo height={72} />
        <h1 className="mt-8 text-[length:var(--text-page)]">Sign in</h1>
        <p className="mt-1 text-[13px] text-muted">Luxel Decor &amp; Flowers studio office. Team access only.</p>
        {reason && <p className="mt-4 border-l-2 border-ink bg-surface-2 px-3 py-2 text-sm" role="status">{reason}</p>}
        {mode === "dev" ? (
          <form action={devLogin} className="mt-6 border-t border-rule">
            <p className="py-2 text-[13px] text-muted">Local development: choose who you are.</p>
            {users.map((u) => (
              <button key={u.id} name="userId" value={u.id} className="flex min-h-12 w-full items-center justify-between border-b border-rule px-1 text-left text-sm font-semibold hover:bg-surface-2 focus-visible:bg-surface-2">
                <span>{u.name}</span>
                <span className="text-[13px] font-normal text-muted capitalize">{u.role}</span>
              </button>
            ))}
            {!users.length && <p className="py-2 text-sm font-semibold">No users found. Run <code>pnpm db:seed</code>.</p>}
          </form>
        ) : (
          <div className="mt-6"><SupabaseLogin url={process.env.NEXT_PUBLIC_SUPABASE_URL!} anonKey={process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!} /></div>
        )}
      </div>
    </main>
  );
}
