"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  ArrowDownToLine, Bell, CalendarCheck2, CalendarRange, ChevronsUpDown, Flower2, LayoutDashboard, LogOut, Menu, Plus,
  Settings, Truck, Users, X, Handshake, type LucideIcon, Landmark, LineChart, HandCoins, TrendingUp, ShieldCheck, FileText, MapPin, PieChart, UserCog, ScrollText, UserRound,
} from "lucide-react";

type DivisionKey = "sales" | "ops" | "floral" | "finance" | "admin";
/** Luxel's modules. Each person sees only the ones they have access to (Team & access). */
const DIVISIONS: { key: DivisionKey; label: string; href: string | null; icon: LucideIcon }[] = [
  { key: "sales", label: "Sales & CRM", href: "/", icon: Handshake },
  { key: "ops", label: "Fulfillment & Ops", href: "/ops", icon: Truck },
  { key: "finance", label: "Finance", href: "/finance", icon: Landmark },
  { key: "floral", label: "Floral orders", href: "/floral", icon: Flower2 },
  { key: "admin", label: "Admin", href: "/settings", icon: ShieldCheck },
];

const under = (path: string, base: string) => path === base || path.startsWith(base + "/");
export function divisionOf(path: string): DivisionKey | "account" {
  if (under(path, "/ops")) return "ops";
  if (under(path, "/finance")) return "finance";
  if (under(path, "/floral")) return "floral";
  if (under(path, "/settings") || under(path, "/admin")) return "admin";
  if (under(path, "/account")) return "account";
  return "sales";
}

interface Section { href: string; label: string; icon: LucideIcon; exact?: boolean; show?: boolean }

export interface ShellProps {
  user: { name: string; role: string };
  canImport: boolean;
  canSettings: boolean;
  /** module levels (none | view | edit | manage) */
  access: Record<string, string>;
  notes: { id: string; title: string; leadId: string | null }[];
  children: React.ReactNode;
}

function sectionsFor(division: string, p: Pick<ShellProps, "canImport" | "canSettings" | "access">): Section[] {
  if (division === "ops") return [{ href: "/ops", label: "Event board", icon: CalendarRange, exact: true }];
  if (division === "floral")
    return [
      { href: "/floral", label: "Weeks ahead", icon: Flower2, exact: true },
      { href: "/floral/week", label: "This week", icon: Flower2 },
      { href: "/floral/recipes", label: "Recipes & flowers", icon: Flower2 },
    ];
  if (division === "finance")
    return [
      { href: "/finance", label: "Contracts & revenue", icon: Landmark, exact: true },
      { href: "/finance/bookings", label: "Bookings", icon: HandCoins },
      { href: "/finance/receivables", label: "Receivables", icon: HandCoins },
      { href: "/finance/reconcile", label: "Reconcile", icon: HandCoins },
      { href: "/finance/accounts", label: "Profit & cash", icon: LineChart },
      { href: "/finance/forecast", label: "Forecast", icon: TrendingUp },
    ];
  if (division === "admin")
    return [
      { href: "/settings", label: "Settings", icon: Settings, exact: true },
      { href: "/settings/team", label: "Team & access", icon: UserCog },
      { href: "/settings/audit", label: "Audit log", icon: ScrollText },
    ];
  if (division === "account") return [{ href: "/account", label: "My account & security", icon: UserRound }];
  return [
    { href: "/", label: "Today", icon: LayoutDashboard, exact: true },
    { href: "/leads", label: "Leads", icon: Users },
    { href: "/follow-ups", label: "My follow-ups", icon: CalendarCheck2 },
    { href: "/pipeline", label: "Pipeline", icon: FileText },
    { href: "/quotes", label: "Quotes", icon: FileText },
    { href: "/venues", label: "Venues & partners", icon: MapPin },
    { href: "/insights", label: "Win/loss insights", icon: PieChart },
    { href: "/imports", label: "Import", icon: ArrowDownToLine, show: p.canImport },
  ].filter((s) => s.show !== false);
}

const isActive = (path: string, s: Section) => (s.exact ? path === s.href : path === s.href || path.startsWith(s.href + "/"));

/** The Luxel Decor & Flowers logo (floral wreath). `height` in px; width follows (about 1.22 × height). */
export function Logo({ height = 64, className = "" }: { height?: number; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src="/brand/luxel-logo.png" alt="Luxel Decor & Flowers" height={height} width={Math.round(height * 1.22)} className={`h-auto select-none ${className}`} style={{ height, width: "auto" }} draggable={false} />
  );
}

/** Just the rose from the logo, for small places (footer, favicon). */
export function LogoMark({ size = 20 }: { size?: number }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src="/brand/luxel-mark.png" alt="" aria-hidden width={size} height={size} style={{ width: size, height: size }} draggable={false} />;
}

function Initials({ name }: { name: string }) {
  const t = name.split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase();
  return <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-surface-2 text-xs font-semibold text-stem-strong">{t}</span>;
}

/** Everything inside the sidebar (also used in the mobile drawer). */
function NavPanel(props: Omit<ShellProps, "children"> & { onNavigate?: () => void }) {
  const path = usePathname();
  const division = divisionOf(path);
  const allowed = DIVISIONS.filter((d) => (props.access[d.key] ?? "none") !== "none");
  const current = DIVISIONS.find((d) => d.key === division) ?? { key: "account" as const, label: "My account", href: "/account", icon: UserRound };
  const [switcher, setSwitcher] = useState(false);
  return (
    <div className="flex h-full flex-col">
      <div className="px-4 pt-4 pb-3">
        <Link href="/" onClick={props.onNavigate} className="inline-flex" aria-label="Luxel home">
          <Logo height={44} />
        </Link>
      </div>

      {/* division switcher */}
      <div className="relative px-3">
        <button
          type="button"
          onClick={() => setSwitcher((o) => !o)}
          aria-expanded={switcher}
          aria-label={`Area: ${current.label}. Switch area`}
          className="flex min-h-11 w-full items-center gap-2 rounded-[var(--radius-control)] px-2 text-left text-sm font-semibold hover:bg-surface-2"
        >
          <span className="flex-1 truncate">{current.label}</span>
          <ChevronsUpDown size={14} className="text-muted" aria-hidden />
        </button>
        {switcher && (
          <ul className="panel absolute inset-x-3 top-full z-40 mt-1 p-1" role="menu">
            {allowed.map((d) => (
              <li key={d.key} role="none">
                {d.href ? (
                  <Link
                    role="menuitem"
                    href={d.href}
                    onClick={() => { setSwitcher(false); props.onNavigate?.(); }}
                    aria-current={d.key === division ? "page" : undefined}
                    className={`flex min-h-11 items-center gap-2 rounded-[var(--radius-control)] px-2 text-sm hover:bg-surface-2 ${d.key === division ? "font-semibold text-accent" : "text-ink"}`}
                  >
                    {d.label}
                  </Link>
                ) : (
                  <span role="menuitem" aria-disabled className="flex min-h-11 cursor-not-allowed items-center gap-2 px-2 text-sm text-faint">
                    {d.label}
                    <span className="ml-auto text-xs">coming next</span>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {division === "sales" && ["edit", "manage"].includes(props.access.sales) && (
        <div className="px-3 pt-3">
          <Link href="/leads/new" onClick={props.onNavigate} className="btn-primary w-full">New lead</Link>
        </div>
      )}

      <nav aria-label="Section" className="mt-4 flex-1 overflow-y-auto px-3">
        <ul>
          {sectionsFor(division, props).map((s) => {
            const active = isActive(path, s);
            return (
              <li key={s.href}>
                <Link
                  href={s.href}
                  onClick={props.onNavigate}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-10 items-center border-l-2 pl-3 pr-2 text-sm max-lg:min-h-11 ${active ? "border-accent font-semibold text-ink" : "border-transparent text-muted hover:text-ink"}`}
                >
                  {s.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="border-t border-rule p-3">
        {props.access.sales !== "none" && <Notifications notes={props.notes} onNavigate={props.onNavigate} />}
        <div className="mt-1 flex items-center gap-2 px-2 py-1">
          <Link href="/account" onClick={props.onNavigate} className="min-w-0 flex-1 leading-tight hover:text-accent" title="My account & security">
            <p className="truncate text-sm font-semibold">{props.user.name}</p>
            <p className="truncate text-xs text-muted capitalize">{props.user.role}</p>
          </Link>
          <form action="/api/auth/logout" method="post">
            <button className="btn-ghost px-2 text-[13px] font-normal text-muted">Sign out</button>
          </form>
        </div>
      </div>
    </div>
  );
}

function Notifications({ notes, onNavigate }: { notes: ShellProps["notes"]; onNavigate?: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex min-h-10 w-full items-center gap-2 rounded-[var(--radius-control)] px-2 text-sm text-muted hover:bg-surface-2 hover:text-ink max-lg:min-h-11"
      >
        Notifications
        {notes.length > 0 && <span className="ml-auto font-semibold text-ink tabular">{notes.length}</span>}
      </button>
      {open && (
        <div className="panel absolute bottom-full left-0 z-50 mb-2 w-80 max-w-[calc(100vw-2rem)] p-1.5">
          <p className="eyebrow px-2 pt-1.5 pb-1">Notifications</p>
          {notes.length === 0 ? (
            <p className="px-2 py-3 text-sm text-muted">You&apos;re all caught up.</p>
          ) : (
            <ul className="max-h-80 overflow-y-auto">
              {notes.map((n) => (
                <li key={n.id}>
                  <Link href={n.leadId ? `/leads/${n.leadId}?seen=${n.id}` : "/"} onClick={() => { setOpen(false); onNavigate?.(); }} className="block min-h-11 rounded-[var(--radius-control)] px-2 py-2.5 text-sm hover:bg-surface-2">
                    {n.title}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/** App frame: fixed sidebar on large screens, top bar + slide-over drawer below that. */
export function Shell(props: ShellProps) {
  const [drawer, setDrawer] = useState(false);
  const path = usePathname();
  useEffect(() => setDrawer(false), [path]);
  useEffect(() => {
    document.body.style.overflow = drawer ? "hidden" : "";
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setDrawer(false);
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [drawer]);
  const division = DIVISIONS.find((d) => d.key === divisionOf(path)) ?? { key: "account" as const, label: "My account", href: "/account", icon: UserRound };

  return (
    <div className="min-h-screen lg:pl-[232px]">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:rounded-md focus:bg-ink focus:px-3 focus:py-2 focus:text-white">Skip to content</a>

      {/* desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[232px] border-r border-rule bg-surface lg:block print:hidden">
        <NavPanel {...props} />
      </aside>

      {/* mobile / tablet top bar */}
      <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-rule bg-surface px-2 lg:hidden print:hidden">
        <button type="button" className="btn-ghost w-11 px-0" onClick={() => setDrawer(true)} aria-label="Open menu" aria-expanded={drawer}>
          <Menu size={20} strokeWidth={1.5} />
        </button>
        <Link href="/" aria-label="Luxel home" className="flex h-11 min-w-11 items-center"><Logo height={34} /></Link>
        <span className="flex-1" />
        <span className="truncate pr-2 text-[13px] text-muted">{division.label}</span>
      </header>

      {/* drawer */}
      <div className={`fixed inset-0 z-50 lg:hidden ${drawer ? "" : "pointer-events-none"}`} aria-hidden={!drawer}>
        <div className={`absolute inset-0 bg-ink/30 ${drawer ? "opacity-100" : "opacity-0"}`} onClick={() => setDrawer(false)} />
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Menu"
          className={`absolute inset-y-0 left-0 w-[284px] max-w-[85vw] border-r border-rule bg-surface shadow-lg ${drawer ? "translate-x-0" : "-translate-x-full"}`}
        >
          <button type="button" className="btn-ghost absolute top-3 right-2 w-11 px-0" onClick={() => setDrawer(false)} aria-label="Close menu"><X size={18} /></button>
          {drawer && <NavPanel {...props} onNavigate={() => setDrawer(false)} />}
        </div>
      </div>

      <main id="main" className="mx-auto w-full max-w-[1280px] min-w-0 overflow-x-clip px-4 pt-5 pb-28 sm:px-6 lg:px-10 lg:pt-8 lg:pb-10">
        {props.children}
        <footer className="mt-16 flex flex-col gap-2 border-t border-rule max-sm:hidden pt-4 text-xs text-muted sm:flex-row sm:items-center sm:justify-between print:hidden">
          <span>Luxel Decor &amp; Flowers · Woodbridge, Ontario</span>
          <nav aria-label="Footer" className="flex flex-wrap gap-x-4 gap-y-1">
            {props.access.sales !== "none" && <Link href="/" className="hover:text-ink">Sales &amp; CRM</Link>}
            {props.access.ops !== "none" && <Link href="/ops" className="hover:text-ink">Fulfillment &amp; Ops</Link>}
            {props.access.finance !== "none" && <Link href="/finance" className="hover:text-ink">Finance</Link>}
            <Link href="/account" className="hover:text-ink">My account</Link>
          </nav>
        </footer>
      </main>
    </div>
  );
}
