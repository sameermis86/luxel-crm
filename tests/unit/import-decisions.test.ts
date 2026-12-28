import { describe, it, expect } from "vitest";
import { decisionFor } from "@/lib/import-decisions";

describe("import row decisions", () => {
  it("errors and rows imported before are always left out", () => {
    expect(decisionFor("error", false, "new", "merge_blanks")).toBe("skip");
    expect(decisionFor("already_imported", true, "new", "merge_blanks")).toBe("skip");
  });
  it("duplicates follow the row's choice, else the default", () => {
    expect(decisionFor("duplicate", true, undefined, "skip")).toBe("skip");
    expect(decisionFor("duplicate", true, undefined, "merge_blanks")).toBe("merge");
    expect(decisionFor("duplicate", true, "new", "skip")).toBe("create");
    expect(decisionFor("duplicate", true, "skip", "merge_blanks")).toBe("skip");
  });
  it("a same-file repeat can't be merged (nothing to merge into)", () => {
    expect(decisionFor("duplicate", false, "merge", "skip")).toBe("skip");
    expect(decisionFor("duplicate", false, undefined, "merge_blanks")).toBe("skip");
  });
  it("new rows import unless left out", () => {
    expect(decisionFor("new", false, undefined, "skip")).toBe("create");
    expect(decisionFor("new", false, "skip", "skip")).toBe("skip");
  });
});
