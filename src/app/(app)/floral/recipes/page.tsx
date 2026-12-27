import { withPage } from "@/server/page";
import { can } from "@/server/auth";
import { loadRecipes } from "@/server/floral";
import { floralFlowers } from "@/db/schema";
import { asc } from "drizzle-orm";
import { formatStems } from "@/lib/floral";
import { PageHeader } from "@/components/page-header";
import { AddFlower, FlowerRow, RecipeForm } from "../parts";

export const dynamic = "force-dynamic";
export const metadata = { title: "Recipes & flowers" };

const CATEGORY: Record<string, string> = { table: "Tables", bouquet: "Bouquets", personal: "Boutonnieres, corsages and crowns", ceremony: "Ceremony and floor", lobby: "Lobby and cake", other: "Other" };

/** The recipe library (stems per piece, which Goodshuffle items use it) and the flower catalog (supplier, pack size). */
export default async function RecipesPage() {
  const d = await withPage(async (tx, p) => ({
    recipes: await loadRecipes(tx),
    flowers: await tx.select().from(floralFlowers).orderBy(asc(floralFlowers.name)),
    canManage: can(p.session, "floral:manage"),
  }), "floral:view");
  const cats = Object.keys(CATEGORY).filter((c) => d.recipes.some((r) => r.category === c));

  return (
    <div>
      <PageHeader title="Recipes & flowers" description="Starting recipes come from Luxel's 2026 florist sheets (ivory and greenery). Changing a recipe affects new drafts only; event lines keep their own copy." />
      {cats.map((c) => (
        <section key={c} aria-labelledby={`h-${c}`} className="mb-8">
          <h2 id={`h-${c}`} className="mb-1 text-[length:var(--text-section)]">{CATEGORY[c]}</h2>
          <ul className="border-t border-rule">
            {d.recipes.filter((r) => r.category === c).map((r) => (
              <li key={r.id} className="border-b border-rule py-3">
                <p className="text-[13px] font-semibold">{r.name}{r.perFoot ? <span className="font-normal text-muted"> · per foot</span> : null}{!r.active ? <span className="font-normal text-muted"> · not in use</span> : null}</p>
                {d.canManage ? (
                  <details className="mt-1"><summary className="cursor-pointer text-[13px] text-muted hover:text-ink">{formatStems(r.stems)}</summary><div className="mt-2"><RecipeForm recipe={r} stemsText={formatStems(r.stems)} /></div></details>
                ) : (
                  <p className="text-[13px] text-muted">{formatStems(r.stems)}</p>
                )}
                {r.description && <p className="text-[13px]">{r.description}</p>}
              </li>
            ))}
          </ul>
        </section>
      ))}

      <section aria-labelledby="h-flowers" className="mt-10">
        <h2 id="h-flowers" className="mb-1 text-[length:var(--text-section)]">Flower catalog</h2>
        <p className="mb-2 text-[13px] text-muted">Supplier and pack size decide the &quot;To order&quot; number on each week&apos;s stem order. Cost each (per stem or bunch) gives floral cost per event; lead days set the order-by date (transit plus processing before the event).</p>
        <div className="overflow-x-auto">
          <table className="w-full border-t border-rule text-[13px]">
            <thead><tr className="border-b border-rule"><th className="th pl-0">Flower</th><th className="th">Supplier</th><th className="th text-right">Pack</th><th className="th">Unit</th><th className="th text-right">Cost each</th><th className="th text-right">Lead days</th><th className="th pr-0"><span className="sr-only">Save</span></th></tr></thead>
            <tbody>{d.flowers.map((f) => <FlowerRow key={f.id} f={f} canManage={d.canManage} />)}</tbody>
          </table>
        </div>
        {d.canManage && <AddFlower />}
      </section>
    </div>
  );
}
