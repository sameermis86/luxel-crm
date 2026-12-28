/** What to do with a duplicate import row: leave it out, fill the blanks on the existing lead, or import it as a separate lead. */
export type RowDecision = "skip" | "merge" | "new";
export type RowKind = "new" | "duplicate" | "already_imported" | "error";

/**
 * What a reviewed row does on import. Shared by the review table (so its counts are exact) and commitImport (which applies it).
 * Errors and rows imported before are always left out; a same-file repeat has no record to merge into.
 */
export function decisionFor(kind: RowKind, hasMatch: boolean, choice: RowDecision | undefined, onDuplicate: "skip" | "merge_blanks"): "create" | "merge" | "skip" {
  if (kind === "error" || kind === "already_imported") return "skip";
  if (kind === "new") return choice === "skip" ? "skip" : "create";
  const d = choice ?? (onDuplicate === "merge_blanks" ? "merge" : "skip");
  if (d === "new") return "create";
  if (d === "merge") return hasMatch ? "merge" : "skip";
  return "skip";
}
