"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import Papa from "papaparse";
import { suggestMappingAction, previewImportAction, commitImportAction, type ImportPayload } from "./actions";
import type { Preview, CommitResult } from "@/server/import/csv";
import { decisionFor, type RowDecision } from "@/lib/import-decisions";

type Opt = { value: string; label: string };
type Filter = "all" | "new" | "duplicate" | "error";
const STEPS = ["File", "Columns", "Review", "Done"] as const;

export function ImportWizard({ fields, presets, sources }: { fields: Opt[]; presets: { id: string; label: string }[]; sources: Opt[] }) {
  const [fileName, setFileName] = useState("");
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [headers, setHeaders] = useState<string[]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [autoMapped, setAutoMapped] = useState(0);
  const [presetId, setPresetId] = useState<string | null>(null);
  const [defaultSource, setDefaultSource] = useState<string>("");
  const [onDuplicate, setOnDuplicate] = useState<"skip" | "merge_blanks">("skip");
  const [decisions, setDecisions] = useState<Record<number, RowDecision>>({});
  const [filter, setFilter] = useState<Filter>("all");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [result, setResult] = useState<CommitResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const step = result ? 3 : preview ? 2 : headers.length ? 1 : 0;

  const payload = (): ImportPayload => ({
    fileName,
    rows,
    mapping: mapping as ImportPayload["mapping"],
    presetId,
    defaultSource: (defaultSource || null) as ImportPayload["defaultSource"],
    onDuplicate,
    decisions: Object.fromEntries(Object.entries(decisions).map(([k, v]) => [String(k), v])),
  });

  function onFile(file: File) {
    setError(null);
    setPreview(null);
    setResult(null);
    setDecisions({});
    setFileName(file.name);
    Papa.parse<Record<string, string>>(file, {
      header: true,
      skipEmptyLines: "greedy",
      transformHeader: (h) => h.trim(),
      complete: (res) => {
        const hs = (res.meta.fields ?? []).filter(Boolean);
        setHeaders(hs);
        setRows(res.data);
        start(async () => {
          const s = await suggestMappingAction(hs);
          setMapping(s.mapping);
          setAutoMapped(Object.values(s.mapping).filter((v) => v !== "ignore").length);
          setPresetId(s.presetId);
        });
      },
      error: (e) => setError(e.message),
    });
  }

  const run = (kind: "preview" | "commit") =>
    start(async () => {
      setError(null);
      if (kind === "preview") {
        const r = await previewImportAction(payload());
        if (r.ok) { setPreview(r.data); setFilter(r.data.duplicateCount ? "duplicate" : "all"); }
        else setError(r.error);
      } else {
        const r = await commitImportAction(payload());
        if (r.ok) { setResult(r.data); setPreview(null); }
        else setError(r.error);
      }
    });

  const changed = () => { setPreview(null); setResult(null); };

  const plan = useMemo(() => {
    const out = { create: 0, merge: 0, skip: 0 };
    for (const r of preview?.rows ?? []) out[decisionFor(r.status, !!r.match, decisions[r.rowNumber], onDuplicate)]++;
    return out;
  }, [preview, decisions, onDuplicate]);

  const shown = (preview?.rows ?? []).filter((r) =>
    filter === "all" ? true : filter === "duplicate" ? r.status === "duplicate" || r.status === "already_imported" : r.status === filter,
  );
  const setAll = (d: RowDecision) => setDecisions((cur) => {
    const next = { ...cur };
    for (const r of preview?.rows ?? []) if (r.status === "duplicate") next[r.rowNumber] = d === "merge" && !r.match ? "skip" : d;
    return next;
  });

  return (
    <section className="card space-y-5 py-4" aria-label="Import a CSV">
      <ol className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]" aria-label="Steps">
        {STEPS.map((s, i) => (
          <li key={s} aria-current={i === step ? "step" : undefined} className={`flex items-center gap-1.5 ${i === step ? "font-semibold text-ink" : i < step ? "text-ink-soft" : "text-faint"}`}>
            <span className={`flex size-5 items-center justify-center rounded-full border text-[11px] tabular ${i < step ? "border-em bg-em-soft text-em" : i === step ? "border-ink" : "border-rule"}`}>{i < step ? "✓" : i + 1}</span>
            {s}
          </li>
        ))}
      </ol>

      <div className="flex flex-wrap items-end gap-4">
        <label className="block">
          <span className="label">CSV file</span>
          <input type="file" accept=".csv,text/csv" className="input" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
        </label>
        {headers.length > 0 && (
          <>
            <label className="block">
              <span className="label">Preset</span>
              <select className="input max-sm:h-11" value={presetId ?? ""} onChange={(e) => { setPresetId(e.target.value || null); changed(); }}>
                <option value="">None (generic)</option>
                {presets.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              </select>
            </label>
            <label className="block">
              <span className="label">Source when the file has none</span>
              <select className="input max-sm:h-11" value={defaultSource} onChange={(e) => { setDefaultSource(e.target.value); changed(); }}>
                <option value="">Other</option>
                {sources.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </label>
          </>
        )}
      </div>

      {headers.length > 0 && !result && (
        <div>
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-[length:var(--text-section)] font-semibold">Columns</h3>
            <p className="text-xs text-muted tabular">{fileName} · {rows.length} rows · matched {autoMapped} of {headers.length} columns automatically</p>
          </div>
          <div className="overflow-x-auto rounded-[var(--radius-card)] border border-rule">
            <table className="w-full text-[13px]">
              <thead><tr><th className="th pl-3">CSV column</th><th className="th max-sm:hidden">Sample</th><th className="th">Maps to</th></tr></thead>
              <tbody className="divide-y divide-rule">
                {headers.map((h) => (
                  <tr key={h} className={mapping[h] === "ignore" ? "text-muted" : ""}>
                    <td className="td pl-3 font-medium">{h}<span className="block truncate text-xs font-normal text-muted sm:hidden">{rows.find((r) => r[h])?.[h] ?? ""}</span></td>
                    <td className="td max-w-[260px] truncate text-muted max-sm:hidden">{rows.find((r) => r[h])?.[h] ?? ""}</td>
                    <td className="td">
                      <select className="input max-w-[220px] max-sm:h-11 max-sm:w-32" value={mapping[h] ?? "ignore"} aria-label={`Map column ${h}`} onChange={(e) => { setMapping((m) => ({ ...m, [h]: e.target.value })); changed(); }}>
                        {fields.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!preview && (
            <div className="mt-3 flex items-center gap-3">
              <button className="btn max-sm:h-11" disabled={pending || !rows.length} onClick={() => run("preview")}>{pending ? "Checking…" : "Check for duplicates"}</button>
              <span className="text-xs text-muted">Nothing is saved until you import.</span>
            </div>
          )}
        </div>
      )}

      {error && <p className="text-sm font-semibold text-warn" role="alert">{error}</p>}

      {preview && (
        <div className="space-y-3">
          <h3 className="text-[length:var(--text-section)] font-semibold">Review</h3>
          <div className="grid grid-cols-3 gap-2" role="group" aria-label="Show rows">
            {([["new", "New", preview.newCount], ["duplicate", "Duplicates", preview.duplicateCount], ["error", "Errors", preview.errorCount]] as const).map(([k, label, n]) => (
              <button key={k} type="button" onClick={() => setFilter(filter === k ? "all" : k)} aria-pressed={filter === k}
                className={`rounded-[var(--radius-card)] border px-3 py-2 text-left transition-colors max-sm:min-h-11 ${filter === k ? "border-ink" : "border-rule hover:border-rule-strong"}`}>
                <span className="block text-xs text-muted">{label}</span>
                <span className={`figure ${k === "error" && n ? "text-warn" : ""}`}>{n}</span>
              </button>
            ))}
          </div>

          {preview.duplicateCount > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-[13px]">
              <span className="text-muted">All duplicates:</span>
              <button type="button" className="btn-ghost btn-sm" onClick={() => setAll("skip")}>Skip</button>
              <button type="button" className="btn-ghost btn-sm" onClick={() => setAll("merge")}>Merge</button>
              <label className="ml-auto flex items-center gap-2 text-xs text-muted">
                <input type="checkbox" checked={onDuplicate === "merge_blanks"} onChange={(e) => setOnDuplicate(e.target.checked ? "merge_blanks" : "skip")} /> Merge by default
              </label>
            </div>
          )}

          <div className="max-h-[28rem] overflow-auto rounded-[var(--radius-card)] border border-rule">
            {shown.length === 0 ? (
              <p className="p-4 text-[13px] text-muted">No rows here. <button type="button" className="link-action" onClick={() => setFilter("all")}>Show all</button></p>
            ) : (
              <ul className="divide-y divide-rule">
                {shown.map((r) => {
                  const o = decisionFor(r.status, !!r.match, decisions[r.rowNumber], onDuplicate);
                  return (
                    <li key={r.rowNumber} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-[13px]">
                      <span className="w-10 shrink-0 text-xs text-faint tabular">{r.rowNumber}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium">{r.name}</span>
                        <span className="block text-xs text-muted sm:truncate">
                          {r.match ? <>Matches <Link className="underline" href={`/leads/${r.match.id}`} target="_blank">{r.match.recordId} {r.match.name}</Link>{r.match.eventDate ? ` · ${r.match.eventDate}` : ""} · {r.reasons.join(", ").replace(/_/g, " ")}</>
                            : r.reasons.length ? r.reasons.join("; ") : [r.email, r.eventDate].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                      {r.status === "duplicate" ? (
                        <select aria-label={`Row ${r.rowNumber}`} className="input-quiet max-sm:ml-[3.25rem] max-sm:h-11 max-sm:basis-full" value={decisions[r.rowNumber] ?? (onDuplicate === "merge_blanks" && r.match ? "merge" : "skip")} onChange={(e) => setDecisions((d) => ({ ...d, [r.rowNumber]: e.target.value as RowDecision }))}>
                          <option value="skip">Skip</option>
                          {r.match && <option value="merge">Merge (fill blanks)</option>}
                          <option value="new">Import as new</option>
                        </select>
                      ) : (
                        <span className={`chip ${o === "create" ? "bg-em-soft! text-em" : r.status === "error" ? "bg-warn-soft! text-warn" : ""}`}>{o === "create" ? "New" : r.status === "error" ? "Error" : "Already imported"}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button className="btn-primary max-sm:h-11" disabled={pending || plan.create + plan.merge === 0} onClick={() => run("commit")}>
              {pending ? "Importing…" : `Import ${plan.create} new${plan.merge ? `, merge ${plan.merge}` : ""}`}
            </button>
            <span className="text-xs text-muted tabular">{plan.skip} left out · undo removes everything this import added</span>
          </div>
        </div>
      )}

      {result && (
        <div className="rounded-[var(--radius-card)] border border-em/30 bg-em-soft p-3 text-[13px]" role="status">
          <span className="font-semibold">{result.created} created</span>, {result.merged} merged, {result.skipped} left out{result.errors.length ? `, ${result.errors.length} errors` : ""}.{" "}
          <Link className="link-action" href={`/leads?import_batch=${result.batchId}`}>View the imported leads</Link>
        </div>
      )}
    </section>
  );
}
