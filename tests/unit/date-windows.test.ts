import { describe, it, expect } from "vitest";
import { dayWindows } from "@/lib/date-windows";

describe("busy days as windows with the day before and after", () => {
  it("one busy Saturday: Fri, Sat, Sun", () => {
    expect(dayWindows(["2027-06-12"])).toEqual([{ start: "2027-06-11", end: "2027-06-13", days: ["2027-06-11", "2027-06-12", "2027-06-13"] }]);
  });
  it("busy days close together merge; far ones stay apart; order and repeats don't matter", () => {
    expect(dayWindows(["2027-07-10", "2027-06-14", "2027-06-12", "2027-06-12"]).map((w) => [w.start, w.end])).toEqual([["2027-06-11", "2027-06-15"], ["2027-07-09", "2027-07-11"]]);
  });
  it("crosses a month end and respects the limit", () => {
    expect(dayWindows(["2027-02-28"])[0]).toMatchObject({ start: "2027-02-27", end: "2027-03-01" });
    expect(dayWindows(["2027-01-01", "2027-02-01", "2027-03-01"], 2)).toHaveLength(2);
  });
});
