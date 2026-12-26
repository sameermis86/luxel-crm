"use client";

import Link from "next/link";

/** Any screen that fails to load: say so plainly, offer a retry and a way home. */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div role="alert" className="max-w-lg border-t border-rule pt-6">
      <h1 className="text-[length:var(--text-page)]">This page didn&apos;t load</h1>
      <p className="mt-2 text-sm text-muted">Nothing was changed. Try again; if it keeps happening, send Sameer the code below.</p>
      {error.digest && <p className="mt-2 font-mono text-xs text-muted">Code {error.digest}</p>}
      <div className="mt-5 flex gap-2">
        <button type="button" className="btn-primary" onClick={reset}>Try again</button>
        <Link href="/" className="btn">Go to Home</Link>
      </div>
    </div>
  );
}
