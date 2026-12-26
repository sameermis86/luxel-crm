"use client";

import { useEffect, useState, useTransition } from "react";
import { Bell, BellOff } from "lucide-react";
import { removeSubscriptionAction, saveSubscriptionAction, testAlertAction } from "./alerts-actions";

const fromB64url = (s: string) => {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
};
const b64url = (buf: ArrayBuffer | null) => (buf ? btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : "");

/** "Alerts on this device": registers the service worker and a push subscription. */
export function DeviceAlerts({ publicKey, devices }: { publicKey: string | null; devices: number }) {
  const [state, setState] = useState<"checking" | "unsupported" | "ios-install" | "off" | "on" | "blocked">("checking");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    (async () => {
      const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
      const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone;
      if (!("serviceWorker" in navigator) || !("PushManager" in window)) return setState(ios && !standalone ? "ios-install" : "unsupported");
      if (Notification.permission === "denied") return setState("blocked");
      const reg = await navigator.serviceWorker.register("/sw.js");
      const sub = await reg.pushManager.getSubscription();
      setState(sub ? "on" : "off");
    })().catch(() => setState("unsupported"));
  }, []);

  const turnOn = () =>
    start(async () => {
      setMsg(null);
      if (!publicKey) return setMsg({ ok: false, text: "Alerts aren't configured on the server yet." });
      const perm = await Notification.requestPermission();
      if (perm !== "granted") return setState(perm === "denied" ? "blocked" : "off");
      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64url(publicKey) });
      const label = /iphone/i.test(navigator.userAgent) ? "iPhone" : /android/i.test(navigator.userAgent) ? "Android" : /mac/i.test(navigator.userAgent) ? "Mac" : "Browser";
      const r = await saveSubscriptionAction({ endpoint: sub.endpoint, p256dh: b64url(sub.getKey("p256dh")), auth: b64url(sub.getKey("auth")), label });
      if (r.ok) { setState("on"); setMsg({ ok: true, text: "Alerts are on for this device." }); }
      else setMsg({ ok: false, text: r.error });
    });

  const turnOff = () =>
    start(async () => {
      const reg = await navigator.serviceWorker.getRegistration("/sw.js");
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        await removeSubscriptionAction(sub.endpoint);
        await sub.unsubscribe();
      }
      setState("off");
      setMsg({ ok: true, text: "Alerts are off for this device." });
    });

  return (
    <div className="space-y-3 text-sm">
      {state === "ios-install" && (
        <p className="rounded-[var(--radius-control)] bg-card-2 px-3 py-2">On iPhone, first add Luxel CRM to your home screen: tap <strong className="font-semibold">Share</strong> → <strong className="font-semibold">Add to Home Screen</strong>, open it from there, sign in, and come back to this page.</p>
      )}
      {state === "unsupported" && <p className="text-muted">This browser can&apos;t show alerts. Try Safari on iPhone (from the home screen), or Chrome.</p>}
      {state === "blocked" && <p className="text-muted">Notifications are blocked for this site. Allow them in your phone or browser settings, then reload.</p>}
      <div className="flex flex-wrap items-center gap-2">
        {state === "off" && <button type="button" className="btn btn-sm" disabled={pending} onClick={turnOn}><Bell size={13} strokeWidth={1.75} aria-hidden /> Turn on alerts on this device</button>}
        {state === "on" && <button type="button" className="btn btn-sm" disabled={pending} onClick={turnOff}><BellOff size={13} strokeWidth={1.75} aria-hidden /> Turn off on this device</button>}
        {devices > 0 && (
          <button type="button" className="btn btn-sm" disabled={pending} onClick={() => start(async () => { const r = await testAlertAction(); setMsg(r.ok ? { ok: true, text: r.message ?? "Sent" } : { ok: false, text: r.error }); })}>
            Send a test alert
          </button>
        )}
        <span className="text-xs text-muted">{devices} device{devices === 1 ? "" : "s"} with alerts on</span>
      </div>
      {msg && <p role="status" className={msg.ok ? "text-stem-strong" : "font-semibold text-ink"}>{msg.text}</p>}
    </div>
  );
}
