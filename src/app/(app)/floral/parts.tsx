"use client";

import { useActionState, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { addFlowerAction, addLineAction, generateNowAction, removeLineAction, saveFlowerAction, saveLineAction, saveOrderedAction, saveRecipeAction, type R } from "./actions";

const Msg = ({ s }: { s: R | null }) => (s ? <span role="status" className={`text-xs ${s.ok ? "text-muted" : "font-semibold text-ink"}`}>{s.ok ? s.message ?? "Saved" : s.error}</span> : null);

export function GenerateButton({ primary = true }: { primary?: boolean }) {
  const router = useRouter();
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button type="button" className={primary ? "btn-primary" : "btn"} disabled={pending} onClick={() => start(async () => {
        const r = await generateNowAction();
        setMsg(r.ok && r.data ? `${r.data.created} new, ${r.data.updated} updated, ${r.data.flagged} removed in Goodshuffle${r.data.unmatched ? `, ${r.data.unmatched} need a recipe` : ""}` : r.ok ? "Up to date" : r.error);
        router.refresh();
      })}>{pending ? "Updating…" : "Update from Goodshuffle"}</button>
      {msg && <span role="status" className="text-[13px] text-muted">{msg}</span>}
    </span>
  );
}

type Recipe = { id: string; name: string };
type Line = { id: string; name: string; quantity: number; recipeId: string | null; stemsText: string; instructions: string | null; source: string; edited: boolean; removed: boolean; needsRecipe: boolean; fromGs: boolean };

/** One florist line: quantity, piece, recipe, stems per piece, instructions. Saving makes it the team's line. */
export function LineRow({ line, recipes, canEdit }: { line: Line; recipes: Recipe[]; canEdit: boolean }) {
  const [state, action, pending] = useActionState(saveLineAction.bind(null, line.id), null);
  const [open, setOpen] = useState(line.needsRecipe);
  const router = useRouter();
  const [removing, startRemove] = useTransition();
  if (line.removed) {
    return (
      <li className="border-b border-rule py-2 text-[13px] text-muted">
        <span className="line-through">{line.quantity} × {line.name}</span> <span>· removed in Goodshuffle{line.edited ? " or by the team" : ""}</span>
      </li>
    );
  }
  return (
    <li className="border-b border-rule py-2">
      <div className="flex items-start gap-3">
        <span className="w-12 shrink-0 text-right font-semibold tabular">{line.quantity}</span>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold">{line.name}{line.source === "team" ? <span className="font-normal text-muted"> · added by the team</span> : line.edited ? <span className="font-normal text-muted"> · edited</span> : <span className="font-normal text-muted"> · draft from Goodshuffle</span>}</p>
          <p className={`text-[13px] ${line.needsRecipe ? "font-semibold text-ink" : "text-muted"}`}>{line.needsRecipe ? "Needs a recipe: pick one or write the stems." : line.stemsText}</p>
          {line.instructions && <p className="text-[13px]">{line.instructions}</p>}
        </div>
        {canEdit && <button type="button" className="btn-ghost btn-sm shrink-0" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? "Close" : "Edit"}</button>}
      </div>
      {open && canEdit && (
        <form action={action} className="mt-2 grid gap-2 border-l-2 border-accent pl-3 sm:grid-cols-[90px_minmax(0,1fr)]">
          <label className="block"><span className="label">Quantity</span><input name="quantity" type="number" step="any" min="0" defaultValue={line.quantity} className="input tabular" /></label>
          <label className="block"><span className="label">Recipe</span>
            <select name="recipeId" defaultValue={line.recipeId ?? ""} className="input">
              <option value="">No recipe (write stems below)</option>
              {recipes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </label>
          <label className="block sm:col-span-2"><span className="label">Stems per piece</span>
            <textarea name="stems" rows={2} defaultValue={line.stemsText} className="input" placeholder="7 Playa Blanca rose, 8 White hydrangea, 1/3 Eucalyptus" />
            <span className="hint">Clear this box and pick a recipe to use the recipe&apos;s stems.</span>
          </label>
          <label className="block sm:col-span-2"><span className="label">Instructions for the florist</span>
            <textarea name="instructions" rows={2} defaultValue={line.instructions ?? ""} className="input" placeholder="5x5 vase, fuller look, ivory and blush" />
          </label>
          <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
            <button className="btn-primary btn-sm" disabled={pending}>{pending ? "Saving…" : "Save line"}</button>
            <button type="button" className="btn-ghost btn-sm" disabled={removing} onClick={() => startRemove(async () => { await removeLineAction(line.id); router.refresh(); })}>{line.source === "team" ? "Delete line" : "Hide line"}</button>
            <Msg s={state} />
          </div>
        </form>
      )}
    </li>
  );
}

export function AddLine({ eventId, recipes }: { eventId: string; recipes: Recipe[] }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(addLineAction.bind(null, eventId), null);
  if (!open) return <button type="button" className="btn-ghost btn-sm mt-1" onClick={() => setOpen(true)}>Add a piece</button>;
  return (
    <form action={action} className="mt-2 grid gap-2 border-l-2 border-accent pl-3 sm:grid-cols-[90px_minmax(0,1fr)_minmax(0,1fr)]">
      <label className="block"><span className="label">Quantity</span><input name="quantity" type="number" step="any" min="0" defaultValue={1} className="input tabular" /></label>
      <label className="block"><span className="label">Piece</span><input name="name" className="input" placeholder="Toss bouquet" required /></label>
      <label className="block"><span className="label">Recipe</span>
        <select name="recipeId" defaultValue="" className="input"><option value="">No recipe</option>{recipes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
      </label>
      <label className="block sm:col-span-3"><span className="label">Stems per piece (optional)</span><input name="stems" className="input" placeholder="8 Baccara rose, 3 Burgundy anthurium" /></label>
      <div className="flex items-center gap-2 sm:col-span-3"><button className="btn btn-sm" disabled={pending}>{pending ? "Adding…" : "Add"}</button><button type="button" className="btn-ghost btn-sm" onClick={() => setOpen(false)}>Cancel</button><Msg s={state} /></div>
    </form>
  );
}

/** "Ordered? / From whom?" for one flower in the week. */
export function OrderedCells({ weekStart, flower, ordered, supplier, canEdit }: { weekStart: string; flower: string; ordered: number | null; supplier: string | null; canEdit: boolean }) {
  const [state, action, pending] = useActionState(saveOrderedAction.bind(null, weekStart), null);
  if (!canEdit) return <><td className="td text-right tabular">{ordered ?? "–"}</td><td className="td">{supplier ?? "–"}</td><td className="td" /></>;
  const form = `ord-${flower.replace(/\W+/g, "-")}`;
  return (
    <>
      <td className="td text-right"><input form={form} name="ordered" type="number" step="any" min="0" defaultValue={ordered ?? ""} aria-label={`Ordered ${flower}`} className="input w-20 text-right tabular max-sm:w-24" /></td>
      <td className="td"><input form={form} name="supplier" defaultValue={supplier ?? ""} aria-label={`Supplier for ${flower}`} className="input w-32" /></td>
      <td className="td pr-0">
        <form id={form} action={action} className="flex items-center gap-2"><input type="hidden" name="flower" value={flower} /><button className="btn-ghost btn-sm" disabled={pending}>{pending ? "…" : "Save"}</button><Msg s={state} /></form>
      </td>
    </>
  );
}

export function RecipeForm({ recipe, stemsText }: { recipe: { id: string; name: string; description: string | null; match: string[]; active: boolean }; stemsText: string }) {
  const [state, action, pending] = useActionState(saveRecipeAction.bind(null, recipe.id), null);
  return (
    <form action={action} className="grid gap-2 sm:grid-cols-2">
      <label className="block sm:col-span-2"><span className="label">Stems per piece</span><textarea name="stems" rows={2} defaultValue={stemsText} className="input" /></label>
      <label className="block"><span className="label">Description</span><textarea name="description" rows={2} defaultValue={recipe.description ?? ""} className="input" /></label>
      <label className="block"><span className="label">Goodshuffle names it matches</span><textarea name="match" rows={2} defaultValue={recipe.match.map((m) => m.split("|").join(" + ")).join("\n")} className="input" /><span className="hint">One per line; every word joined by + must be in the item name.</span></label>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={recipe.active} /> In use</label>
        <button className="btn btn-sm" disabled={pending}>{pending ? "Saving…" : "Save recipe"}</button><Msg s={state} />
      </div>
    </form>
  );
}

export function FlowerRow({ f, canManage }: { f: { id: string; name: string; supplier: string | null; packSize: number; unit: string }; canManage: boolean }) {
  const [state, action, pending] = useActionState(saveFlowerAction.bind(null, f.id), null);
  if (!canManage) return <tr className="border-b border-rule"><td className="td pl-0">{f.name}</td><td className="td">{f.supplier ?? "–"}</td><td className="td text-right tabular">{f.packSize}</td><td className="td">{f.unit}</td><td className="td" /></tr>;
  const form = `fl-${f.id}`;
  return (
    <tr className="border-b border-rule">
      <td className="td pl-0">{f.name}</td>
      <td className="td"><input form={form} name="supplier" defaultValue={f.supplier ?? ""} aria-label={`Supplier for ${f.name}`} className="input w-36" /></td>
      <td className="td text-right"><input form={form} name="packSize" type="number" step="any" min="0.01" defaultValue={f.packSize} aria-label={`Pack size for ${f.name}`} className="input w-20 text-right tabular" /></td>
      <td className="td"><select form={form} name="unit" defaultValue={f.unit} aria-label={`Unit for ${f.name}`} className="input w-24"><option value="stem">stems</option><option value="bunch">bunches</option></select></td>
      <td className="td pr-0"><form id={form} action={action} className="flex items-center gap-2"><button className="btn-ghost btn-sm" disabled={pending}>Save</button><Msg s={state} /></form></td>
    </tr>
  );
}

export function AddFlower() {
  const [state, action, pending] = useActionState(addFlowerAction, null);
  return (
    <form action={action} className="mt-3 flex flex-wrap items-end gap-2">
      <label className="block"><span className="label">New flower</span><input name="name" className="input w-48" placeholder="Burgundy calla lily" required /></label>
      <label className="block"><span className="label">Supplier</span><input name="supplier" className="input w-36" placeholder="OFG" /></label>
      <label className="block"><span className="label">Pack</span><input name="packSize" type="number" step="any" min="0.01" defaultValue={10} className="input w-20 tabular" /></label>
      <label className="block"><span className="label">Unit</span><select name="unit" defaultValue="stem" className="input w-24"><option value="stem">stems</option><option value="bunch">bunches</option></select></label>
      <button className="btn" disabled={pending}>Add flower</button><Msg s={state} />
    </form>
  );
}
