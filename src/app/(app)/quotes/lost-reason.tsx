"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { LOST_REASON_LABELS } from "@/lib/status";
import { setLostReasonAction } from "./actions";

export function LostReasonPicker({ leadId }: { leadId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  return (
    <span className="inline-flex items-center gap-2">
      <select
        aria-label="Why was it lost?"
        className="input h-8 max-sm:h-11 w-auto py-0 text-[13px]"
        defaultValue=""
        disabled={pending}
        onChange={(e) => {
          const v = e.target.value;
          if (!v) return;
          start(async () => {
            const r = await setLostReasonAction(leadId, v, null);
            if (r.ok) router.refresh();
            else setErr(r.error);
          });
        }}
      >
        <option value="">Why lost?</option>
        {Object.entries(LOST_REASON_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select>
      {err && <span className="text-xs font-semibold text-ink">{err}</span>}
    </span>
  );
}
