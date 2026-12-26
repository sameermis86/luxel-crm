"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import Papa from "papaparse";
import { accountMatcher, parseLedger, type AccountRef, type ParsedLedger } from "@/lib/ledger";
import { addLedgerLinesAction, finishLedgerImportAction, startLedgerImportAction } from "../actions";

const cad = (n: number) => n.toLocaleString("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 });
const CHUNK = 2000;

/** Read a Wave CSV in the browser, show what it contains, then upload it in chunks. */
export function LedgerImportForm({ accounts }: { accounts: AccountRef[] }) {
  const router = useRouter();
  const [file, setFile] = useState<{ name: string; parsed: ParsedLedger } | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const match = useMemo(() => accountMatcher(accounts), [accounts]);

  const onFile = async (f: File | undefined) => {
    setMsg(null);
    setFile(null);
    if (!f) return;
    const buf = await f.arrayBuffer();
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(buf);
    } catch {
      text = new TextDecoder("windows-1252").decode(buf);
    }
    const res = Papa.parse<string[]>(text, { header: false, skipEmptyLines: false });
    const parsed = parseLedger(res.data as string[][]);
    if ("error" in parsed) return setMsg({ ok: false, text: parsed.error });
    setFile({ name: f.name, parsed });
  };

  const summary = useMemo(() => {
    if (!file) return null;
    const by = new Map<string, { account: string; type: string | null; subtype: string | null; lines: number; net: number }>();
    for (const l of file.parsed.lines) {
      const s = by.get(l.account) ?? { account: l.account, ...match(l.account, l.accountType), lines: 0, net: 0 };
      s.lines++;
      s.net += l.debit - l.credit;
      by.set(l.account, s);
    }
    const accts = [...by.values()];
    // one-amount-column files: income should come out as credits; if not, the file's sign is the other way round
    const flip = file.parsed.amountOnly && accts.filter((a) => a.type === "INCOME").reduce((s, a) => s + a.net, 0) > 0 ? -1 : 1;
    const sumType = (t: string, sub?: (s: string | null) => boolean) => accts.filter((a) => a.type === t && (!sub || sub(a.subtype))).reduce((s, a) => s + a.net * flip, 0);
    const income = -sumType("INCOME");
    const cogs = sumType("EXPENSE", (s) => s === "COST_OF_GOODS_SOLD");
    const expenses = sumType("EXPENSE", (s) => s !== "COST_OF_GOODS_SOLD");
    const unknown = accts.filter((a) => !a.type);
    const debits = file.parsed.lines.reduce((s, l) => s + l.debit, 0);
    const credits = file.parsed.lines.reduce((s, l) => s + l.credit, 0);
    return { accounts: accts.length, income, cogs, expenses, net: income - cogs - expenses, unknown, balanced: Math.abs(debits - credits) < 1 };
  }, [file, match]);

  const upload = () =>
    start(async () => {
      if (!file) return;
      const p = file.parsed;
      setMsg(null);
      setProgress("Starting…");
      const s = await startLedgerImportAction({ filename: file.name, format: p.format, from: p.from, to: p.to, amountOnly: p.amountOnly, openings: p.openings });
      if (!s.ok) { setProgress(null); return setMsg({ ok: false, text: s.error }); }
      for (let i = 0; i < p.lines.length; i += CHUNK) {
        setProgress(`Uploading ${Math.min(i + CHUNK, p.lines.length).toLocaleString()} of ${p.lines.length.toLocaleString()} lines…`);
        const r = await addLedgerLinesAction({ importId: s.data, lines: p.lines.slice(i, i + CHUNK) });
        if (!r.ok) { setProgress(null); return setMsg({ ok: false, text: r.error }); }
      }
      setProgress("Saving…");
      const f = await finishLedgerImportAction(s.data);
      setProgress(null);
      if (!f.ok) return setMsg({ ok: false, text: f.error });
      setMsg({
        ok: true,
        text: `Uploaded ${f.data.lines.toLocaleString()} lines for ${f.data.from} to ${f.data.to}${f.data.replaced ? `, replacing ${f.data.replaced.toLocaleString()} lines uploaded before for those dates` : ""}.${f.data.unmatched ? ` ${f.data.unmatched} lines are on accounts we couldn't match to Wave and are left out of the P&L.` : ""}`,
      });
      setFile(null);
      router.refresh();
    });

  return (
    <div className="space-y-4">
      <section className="card py-3">
        <label className="block max-w-md">
          <span className="label">Wave export (CSV)</span>
          <input type="file" accept=".csv,text/csv" className="input" onChange={(e) => onFile(e.target.files?.[0])} disabled={pending} />
        </label>
      </section>

      {file && summary && (
        <section className="card space-y-4 p-5">
          <h2 className="text-[length:var(--text-section)]">What&apos;s in {file.name}</h2>
          <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <Item label="Dates" value={`${file.parsed.from} to ${file.parsed.to}`} />
            <Item label="Lines" value={`${file.parsed.lines.length.toLocaleString()} on ${summary.accounts} accounts`} />
            <Item label="Income" value={cad(summary.income)} />
            <Item label="Net profit" value={cad(summary.net)} sub={`after ${cad(summary.cogs)} cost of goods and ${cad(summary.expenses)} expenses`} />
          </dl>
          <p className="text-xs text-muted">
            Read as {file.parsed.format === "general_ledger" ? "Wave's Account Transactions report" : "a transactions export"}
            {file.parsed.skipped > 0 && `; ${file.parsed.skipped} row(s) without a date or amount skipped`}.
            {" "}Check the income and net profit against Wave&apos;s Profit &amp; Loss report for the same dates before uploading.
            {!summary.balanced && file.parsed.format === "transactions" && " Debits and credits in this file don't add up to the same total, so it may be missing lines."}
          </p>
          {summary.unknown.length > 0 && (
            <div className="rounded-[var(--radius-control)] border border-rule bg-surface-2 px-3 py-2 text-sm font-semibold text-ink">
              {summary.unknown.length} account{summary.unknown.length === 1 ? "" : "s"} in the file {summary.unknown.length === 1 ? "isn't" : "aren't"} in Wave&apos;s chart of accounts as synced, so {summary.unknown.length === 1 ? "it's" : "they're"} left out of the P&amp;L:{" "}
              <span className="text-ink">{summary.unknown.slice(0, 8).map((u) => u.account).join(", ")}{summary.unknown.length > 8 ? "…" : ""}</span>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="btn-primary" disabled={pending} onClick={upload}>
              {pending ? "Uploading…" : `Upload ${file.parsed.lines.length.toLocaleString()} lines`}
            </button>
            <span className="text-sm text-muted">{progress ?? `Replaces anything uploaded before for ${file.parsed.from} to ${file.parsed.to}.`}</span>
          </div>
        </section>
      )}

      {msg && (
        <div role="status" className={`rounded-xl border px-4 py-3 text-sm ${msg.ok ? "border-rule bg-surface-2 text-stem-strong" : "border-rule bg-surface-2 font-semibold text-ink"}`}>
          {msg.text}
          {msg.ok && <> · <Link href="/finance/accounts" className="underline">See profit &amp; cash</Link></>}
        </div>
      )}
    </div>
  );
}

function Item({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div>
      <dt className="text-[13px] text-muted">{label}</dt>
      <dd className="mt-0.5 font-semibold tabular">{value}</dd>
      {sub && <dd className="text-xs text-muted">{sub}</dd>}
    </div>
  );
}
