"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  ArrowDownToLine, Bell, CalendarCheck2, CalendarRange, ChevronsUpDown, Flower2, LayoutDashboard, Menu, Moon, PanelLeft, Search, Sun,
  Settings, Truck, Users, X, Handshake, type LucideIcon, Landmark, LineChart, HandCoins, TrendingUp, ShieldCheck, FileText, MapPin, PieChart, UserCog, ScrollText, UserRound,
  Columns3, BookOpen, Scale, Flower, CalendarDays,
  ReceiptText,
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
      { href: "/floral/week", label: "This week", icon: CalendarDays },
      { href: "/floral/recipes", label: "Recipes & flowers", icon: Flower },
    ];
  if (division === "finance")
    return [
      { href: "/finance", label: "Contracts & revenue", icon: Landmark, exact: true },
      { href: "/finance/bookings", label: "Bookings", icon: BookOpen },
      { href: "/finance/receivables", label: "Receivables", icon: HandCoins },
      { href: "/finance/reconcile", label: "Reconcile", icon: Scale },
      { href: "/finance/checks", label: "Tax & prepayments", icon: ReceiptText },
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
    { href: "/pipeline", label: "Pipeline", icon: Columns3 },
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
  return <span className="grid size-7 shrink-0 place-items-center rounded-full border border-rule bg-surface-2 text-[11px] font-semibold text-ink-soft">{t}</span>;
}

/** Everything inside the rail (also used in the mobile drawer). `compact` = the collapsed 60px rail: icons only. */
function NavPanel(props: Omit<ShellProps, "children"> & { onNavigate?: () => void; compact?: boolean; onToggle?: () => void }) {
  const path = usePathname();
  const division = divisionOf(path);
  const allowed = DIVISIONS.filter((d) => (props.access[d.key] ?? "none") !== "none");
  const current = DIVISIONS.find((d) => d.key === division) ?? { key: "account" as const, label: "My account", href: "/account", icon: UserRound };
  const [switcher, setSwitcher] = useState(false);
  const c = !!props.compact;
  return (
    <div className="flex h-full flex-col">
      <div className={`flex h-14 items-center gap-2 ${c ? "justify-center px-2" : "justify-between px-4"}`}>
        {!c && (
          <Link href="/" onClick={props.onNavigate} className="inline-flex items-center gap-2" aria-label="Luxel home">
            <LogoMark size={22} />
            <span className="text-[15px] font-semibold tracking-tight text-ink">Luxel</span>
          </Link>
        )}
        {props.onToggle && (
          <button type="button" onClick={props.onToggle} aria-label={c ? "Expand navigation" : "Collapse navigation"} title="Toggle navigation" className="grid size-8 place-items-center rounded-[var(--radius-control)] text-muted hover:bg-surface-2 hover:text-ink">
            <PanelLeft size={16} strokeWidth={1.6} aria-hidden />
          </button>
        )}
      </div>

      {/* area switcher */}
      <div className="relative px-2.5">
        <button
          type="button"
          onClick={() => setSwitcher((o) => !o)}
          aria-expanded={switcher}
          aria-label={`Area: ${current.label}. Switch area`}
          title={c ? current.label : undefined}
          className={`flex min-h-9 w-full items-center gap-2 rounded-[var(--radius-control)] border border-rule bg-page text-left text-[13px] font-medium text-ink hover:bg-surface-2 max-lg:min-h-11 ${c ? "justify-center px-0" : "px-2.5"}`}
        >
          <current.icon size={15} strokeWidth={1.6} aria-hidden className="shrink-0 text-muted" />
          {!c && <><span className="flex-1 truncate">{current.label}</span><ChevronsUpDown size={14} className="text-muted" aria-hidden /></>}
        </button>
        {switcher && (
          <ul className={`panel absolute top-full z-40 mt-1 p-1 ${c ? "left-2.5 w-56" : "inset-x-2.5"}`} role="menu">
            {allowed.map((d) => (
              <li key={d.key} role="none">
                {d.href ? (
                  <Link
                    role="menuitem"
                    href={d.href}
                    onClick={() => { setSwitcher(false); props.onNavigate?.(); }}
                    aria-current={d.key === division ? "page" : undefined}
                    className={`flex min-h-10 items-center gap-2 rounded-[var(--radius-sm)] px-2 text-[13px] hover:bg-surface-2 ${d.key === division ? "font-semibold text-ink" : "text-ink-soft"}`}
                  >
                    <d.icon size={15} strokeWidth={1.6} aria-hidden className="text-muted" />
                    {d.label}
                  </Link>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>

      <nav aria-label="Section" className="mt-3 flex-1 overflow-y-auto px-2.5">
        <ul className="space-y-0.5">
          {sectionsFor(division, props).map((s) => {
            const active = isActive(path, s);
            return (
              <li key={s.href}>
                <Link
                  href={s.href}
                  onClick={props.onNavigate}
                  aria-current={active ? "page" : undefined}
                  aria-label={c ? s.label : undefined}
                  title={c ? s.label : undefined}
                  className={`flex min-h-[34px] items-center gap-2.5 rounded-[var(--radius-control)] text-[13px] max-lg:min-h-11 ${c ? "justify-center" : "px-2.5"} ${active ? "bg-surface-2 font-semibold text-ink" : "font-medium text-muted hover:bg-surface-2 hover:text-ink"}`}
                >
                  <s.icon size={16} strokeWidth={1.6} aria-hidden className="shrink-0" />
                  {!c && <span className="truncate">{s.label}</span>}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="border-t border-rule p-2.5">
        {props.access.sales !== "none" && <Notifications notes={props.notes} onNavigate={props.onNavigate} compact={c} />}
        {c ? (
          <Link href="/account" onClick={props.onNavigate} aria-label="My account" title={props.user.name} className="mt-1 flex justify-center py-1"><Initials name={props.user.name} /></Link>
        ) : (
          <div className="mt-1 flex items-center gap-2 px-1 py-1">
            <Initials name={props.user.name} />
            <Link href="/account" onClick={props.onNavigate} className="min-w-0 flex-1 leading-tight hover:text-ink" title="My account & security">
              <p className="truncate text-[13px] font-semibold">{props.user.name}</p>
              <p className="truncate text-xs text-muted capitalize">{props.user.role}</p>
            </Link>
            <form action="/api/auth/logout" method="post">
              <button className="btn-ghost h-8 px-2 text-xs font-normal text-muted">Sign out</button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}

function Notifications({ notes, onNavigate, compact }: { notes: ShellProps["notes"]; onNavigate?: () => void; compact?: boolean }) {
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
        aria-label={compact ? `Notifications${notes.length ? `, ${notes.length}` : ""}` : undefined}
        className={`relative flex min-h-[34px] w-full items-center gap-2.5 rounded-[var(--radius-control)] text-[13px] font-medium text-muted hover:bg-surface-2 hover:text-ink max-lg:min-h-11 ${compact ? "justify-center" : "px-2.5"}`}
      >
        <Bell size={16} strokeWidth={1.6} aria-hidden className="shrink-0" />
        {!compact && "Notifications"}
        {notes.length > 0 && (compact ? <span className="absolute top-1 right-2 size-2 rounded-full bg-warn" aria-hidden /> : <span className="chip ml-auto">{notes.length}</span>)}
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

/** Light or dark: saved per browser; the layout's script applies it before the first paint. */
function ThemeToggle() {
  const [dark, setDark] = useState(false);
  useEffect(() => setDark(document.documentElement.classList.contains("dark")), []);
  const flip = () => {
    const next = !dark;
    document.documentElement.classList.toggle("dark", next);
    try { localStorage.setItem("luxel-theme", next ? "dark" : "light"); } catch {}
    setDark(next);
  };
  return (
    <button type="button" onClick={flip} aria-label={dark ? "Switch to light mode" : "Switch to dark mode"} title={dark ? "Light mode" : "Dark mode"} className="grid size-8 shrink-0 place-items-center rounded-[var(--radius-control)] border border-rule text-muted hover:bg-surface-2 hover:text-ink max-lg:size-11">
      {dark ? <Sun size={15} strokeWidth={1.6} aria-hidden /> : <Moon size={15} strokeWidth={1.6} aria-hidden />}
    </button>
  );
}

/** Lead search in the top bar; ⌘K or Ctrl+K focuses it from anywhere. */
function LeadSearch() {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); ref.current?.focus(); }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);
  return (
    <form action="/leads" method="get" role="search" className="relative w-full max-w-[360px]">
      <label htmlFor="global-q" className="sr-only">Search leads</label>
      <Search size={14} strokeWidth={1.6} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-faint" aria-hidden />
      <input ref={ref} id="global-q" name="q" placeholder="Search leads" className="input bg-page pr-12 pl-8" />
      <kbd className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 rounded-[4px] border border-rule bg-surface px-1.5 font-mono text-[10px] text-faint max-sm:hidden">⌘K</kbd>
    </form>
  );
}

/** App frame: collapsible rail on large screens, top bar everywhere, slide-over drawer below lg. */
export function Shell(props: ShellProps) {
  const [drawer, setDrawer] = useState(false);
  const [compact, setCompact] = useState(false);
  const path = usePathname();
  useEffect(() => setDrawer(false), [path]);
  useEffect(() => { try { setCompact(localStorage.getItem("luxel-rail") === "compact"); } catch {} }, []);
  const toggleRail = () => setCompact((c) => { try { localStorage.setItem("luxel-rail", c ? "open" : "compact"); } catch {} return !c; });
  useEffect(() => {
    document.body.style.overflow = drawer ? "hidden" : "";
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setDrawer(false);
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [drawer]);
  const canCreate = divisionOf(path) === "sales" && ["edit", "manage"].includes(props.access.sales);

  return (
    <div className={`min-h-screen ${compact ? "lg:pl-[60px]" : "lg:pl-[232px]"}`}>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:rounded-md focus:bg-ink focus:px-3 focus:py-2 focus:text-on-ink">Skip to content</a>

      {/* desktop rail */}
      <aside className={`fixed inset-y-0 left-0 z-30 hidden border-r border-rule bg-surface lg:block print:hidden ${compact ? "w-[60px]" : "w-[232px]"}`}>
        <NavPanel {...props} compact={compact} onToggle={toggleRail} />
      </aside>

      {/* top bar */}
      <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-rule bg-surface/95 px-2 backdrop-blur sm:gap-3 sm:px-4 lg:px-6 print:hidden">
        <button type="button" className="btn-ghost w-11 px-0 lg:hidden" onClick={() => setDrawer(true)} aria-label="Open menu" aria-expanded={drawer}>
          <Menu size={20} strokeWidth={1.5} />
        </button>
        <Link href="/" aria-label="Luxel home" className="flex h-11 items-center gap-1.5 lg:hidden"><LogoMark size={20} /><span className="text-[15px] font-semibold max-sm:hidden">Luxel</span></Link>
        <div className="flex min-w-0 flex-1 justify-start max-lg:justify-end">{path !== "/leads" && <LeadSearch />}</div>
        <span className="chip capitalize max-md:hidden" title="Your role">{props.user.role}</span>
        <ThemeToggle />
        {canCreate && <Link href="/leads/new" className="btn-primary max-sm:hidden">New lead</Link>}
      </header>

      {/* drawer */}
      <div className={`fixed inset-0 z-50 lg:hidden ${drawer ? "" : "pointer-events-none"}`} aria-hidden={!drawer}>
        <div className={`absolute inset-0 bg-black/40 ${drawer ? "opacity-100" : "opacity-0"}`} onClick={() => setDrawer(false)} />
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Menu"
          className={`absolute inset-y-0 left-0 w-[284px] max-w-[85vw] border-r border-rule bg-surface shadow-lg ${drawer ? "translate-x-0" : "-translate-x-full"}`}
        >
          <button type="button" className="btn-ghost absolute top-1.5 right-2 w-11 px-0" onClick={() => setDrawer(false)} aria-label="Close menu"><X size={18} /></button>
          {drawer && <NavPanel {...props} onNavigate={() => setDrawer(false)} />}
        </div>
      </div>

      <main id="main" className="mx-auto w-full max-w-[1440px] min-w-0 overflow-x-clip px-4 pt-6 pb-28 sm:px-6 lg:px-8 lg:pt-7 lg:pb-12">
        {props.children}
      </main>
    </div>
  );
}
