import Link from "next/link";

/** The one page header: a short title, an optional line of specifics, actions on the right. No eyebrows, no serif. */
export function PageHeader({ eyebrow, title, description, actions, children }: {
  eyebrow?: React.ReactNode;
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <header className="mb-5 lg:mb-6">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          {/* eyebrow kept in the API for compatibility; the shell already says where you are */}
          {eyebrow && <span className="sr-only">{eyebrow}: </span>}
          <h1 className="text-[length:var(--text-page)]">{title}</h1>
          {description && <p className="mt-1 max-w-2xl text-[13px] text-muted">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </header>
  );
}

/** Section heading inside a card or page. */
export function SectionTitle({ title, note, actions }: { title: React.ReactNode; note?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <div className="flex flex-wrap items-baseline gap-x-2.5">
        <h2 className="text-[length:var(--text-section)]">{title}</h2>
        {note && <span className="text-xs text-muted">{note}</span>}
      </div>
      {actions}
    </div>
  );
}

/** Phones: the screen's one primary action, fixed at the bottom within thumb reach (44px+). Hidden from sm up. */
export function BottomAction({ href, label }: { href: string; label: string }) {
  return (
    <div className="fixed inset-x-0 bottom-0 z-30 border-t border-rule bg-surface px-4 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:hidden print:hidden">
      <Link href={href} className="btn-primary w-full">{label}</Link>
    </div>
  );
}
