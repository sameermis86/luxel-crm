import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { withPage } from "@/server/page";
import { waveAccounts } from "@/db/schema";
import { PageHeader } from "@/components/page-header";
import { LedgerImportForm } from "./import-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Upload Wave transactions" };

export default async function LedgerImportPage() {
  const { accounts } = await withPage(
    async (tx) => ({ accounts: await tx.select({ waveId: waveAccounts.waveId, name: waveAccounts.name, displayId: waveAccounts.displayId, type: waveAccounts.type, subtype: waveAccounts.subtype }).from(waveAccounts) }),
    "finance:manage",
  );
  return (
    <div className="space-y-5">
      <Link href="/finance/accounts" className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink"><ArrowLeft size={14} /> Profit &amp; cash</Link>
      <PageHeader
        eyebrow="Finance"
        title="Upload transactions from Wave"
        description="Wave doesn't let other apps read transactions, so they come in as a CSV export. Each upload replaces what was uploaded before for the same dates."
      />
      <section className="card py-3 text-sm">
        <h2 className="text-[length:var(--text-section)]">Export it from Wave</h2>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-muted">
          <li>In Wave, open <span className="text-ink">Reports</span> and choose <span className="text-ink">Account Transactions (General Ledger)</span>.</li>
          <li>Set the dates (for example Jan 1 to today), leave <span className="text-ink">All accounts</span>, and click <span className="text-ink">Update report</span>.</li>
          <li>Click <span className="text-ink">Export</span> → <span className="text-ink">CSV</span>, then choose the file below.</li>
        </ol>
        <p className="hint mt-2">Nothing is saved until you press Upload. Upload again any time (monthly is enough) to bring the numbers up to date.</p>
      </section>
      <LedgerImportForm accounts={accounts} />
    </div>
  );
}
