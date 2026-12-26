"use client";

import { useState } from "react";

/** Phones: the filter form folds behind one button so leads start on the first screen. Wider screens: always open. */
export function FiltersToggle({ active, children }: { active: number; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" className="btn mb-3 w-full justify-between md:hidden" aria-expanded={open} aria-controls="lead-filters" onClick={() => setOpen((o) => !o)}>
        <span>Search and filter</span>
        <span className="text-[13px] font-normal text-muted">{active ? `${active} on` : open ? "Hide" : ""}</span>
      </button>
      <div id="lead-filters" className={`${open ? "block" : "hidden"} md:block`}>{children}</div>
    </div>
  );
}
