"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { changeStatusInlineAction } from "@/app/(app)/leads/actions";

/** A person confirms a likely order-list match: marks the lead Won (logged as their change). */
export function MarkWonButton({ leadId }: { leadId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <span className="inline-flex items-center gap-2">
      <button type="button" className="btn btn-sm max-sm:h-11" disabled={pending} onClick={() => start(async () => {
        const r = await changeStatusInlineAction(leadId, { status: "won", confirmChecklist: true });
        setMsg(r.ok ? "Won" : r.error);
        if (r.ok) router.refresh();
      })}>Mark Won</button>
      {msg && <span role="status" className="text-xs text-muted">{msg}</span>}
    </span>
  );
}
