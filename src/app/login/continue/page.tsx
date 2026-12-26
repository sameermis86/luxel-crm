import { Logo } from "@/components/shell";

export const dynamic = "force-dynamic";
export const metadata = { title: "Set your password" };

const safeNext = (v: string | undefined) => (v && /^\/(?!\/)[\w\-/?=&.]*$/.test(v) ? v : "/account/password");

/**
 * Landing page for invite and password-reset emails. The one-time token is only used when a person presses the
 * button (a POST): mail filters that open every link to scan it (Outlook Safe Links, business mail scanners) use GET,
 * so they can no longer burn the link before the person clicks it.
 */
export default async function ContinuePage({ searchParams }: { searchParams: Promise<{ token_hash?: string; type?: string; next?: string }> }) {
  const sp = await searchParams;
  const type = sp.type === "invite" ? "invite" : sp.type === "recovery" ? "recovery" : null;
  const ok = !!sp.token_hash && !!type;
  return (
    <main className="flex min-h-dvh items-center justify-center bg-paper px-4">
      <div className="w-full max-w-[380px]">
        <div className="mb-8"><Logo height={96} /></div>
        {ok ? (
          <>
            <h1 className="text-[length:var(--text-page)]">{type === "invite" ? "Set your password" : "Set a new password"}</h1>
            <p className="mt-2 text-sm text-muted">Press the button to continue. You'll choose your password on the next screen.</p>
            <form action="/api/auth/confirm" method="post" className="mt-6">
              <input type="hidden" name="token_hash" value={sp.token_hash} />
              <input type="hidden" name="type" value={type!} />
              <input type="hidden" name="next" value={safeNext(sp.next)} />
              <button className="btn-primary h-11 w-full">Continue to set my password</button>
            </form>
            <p className="mt-4 text-xs text-muted">The link works once and expires an hour after it was sent.</p>
          </>
        ) : (
          <>
            <h1 className="text-[length:var(--text-page)]">This link isn't complete</h1>
            <p className="mt-2 text-sm text-muted">Open the link from the email again, or ask for a new one with "Forgot password?" on the sign-in page.</p>
            <a href="/login" className="btn mt-6 inline-flex h-11 w-full items-center justify-center">Go to sign in</a>
          </>
        )}
      </div>
    </main>
  );
}
