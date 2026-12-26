"use client";

import { useState } from "react";
import { SlidersHorizontal } from "lucide-react";

/** Phones: the filter form folds behind one button so leads start on the first screen. Wider screens: always open. */
export function FiltersToggle({ active, children }: { active: number; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" className="btn w-full justify-between md:hidden" aria-expanded={open} aria-controls="lead-filters" onClick={() => setOpen((o) => !o)}>
        <span className="inline-flex items-center gap-1.5"><SlidersHorizontal size={15} strokeWidth={1.75} /> Search &amp; filters</span>
        <span className="text-xs text-muted">{active ? `${active} active` : open ? "Hide" : "Show"}</span>
      </button>
      <div id="lead-filters" className={`${open ? "mt-2 block" : "hidden"} md:mt-0 md:block`}>{children}</div>
    </div>
  );
}
