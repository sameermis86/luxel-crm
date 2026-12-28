import { describe, it, expect } from "vitest";
import { checklistFor, isForward } from "@/lib/checklist";
import { DEFAULT_SETTINGS } from "@/lib/config/defaults";

const items = DEFAULT_SETTINGS.playbook.stageChecklist;

describe("stage exit checklists", () => {
  it("only forward pipeline moves are gated", () => {
    expect(isForward("new", "contacted")).toBe(true);
    expect(isForward("consult_held", "won")).toBe(true);
    expect(isForward("proposal_sent", "contacted")).toBe(false);
    expect(isForward("contacted", "lost")).toBe(false);
    expect(isForward("contacted", "on_hold")).toBe(false);
    expect(isForward("on_hold", "proposal_sent")).toBe(false);
  });

  it("the checklist is the current stage's items with the lead's ticks", () => {
    const c = checklistFor("contacted", items, ["Budget range discussed", "Something not in Settings"])!;
    expect(c.items).toEqual([{ item: "Budget range discussed", done: true }, { item: "Consultation offered", done: false }]);
    expect(c.open).toEqual(["Consultation offered"]);
    expect(checklistFor("won", items, [])).toBeNull();
    expect(checklistFor("new", { ...items, new: [] }, [])).toBeNull();
  });
});
