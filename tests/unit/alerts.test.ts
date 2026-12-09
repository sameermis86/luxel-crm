import { describe, it, expect } from "vitest";
import { createECDH } from "node:crypto";
import { vapidKeys } from "@/server/alerts";

describe("vapidKeys", () => {
  it("are derived from the session secret: stable, valid P-256, and different per secret", () => {
    const a = vapidKeys({ SESSION_SECRET: "s1-very-long-secret-value" })!;
    expect(vapidKeys({ SESSION_SECRET: "s1-very-long-secret-value" })).toEqual(a);
    expect(vapidKeys({ SESSION_SECRET: "another-secret-value-xyz" })!.publicKey).not.toBe(a.publicKey);
    const pub = Buffer.from(a.publicKey, "base64url");
    expect(pub.length).toBe(65);
    const e = createECDH("prime256v1");
    e.setPrivateKey(Buffer.from(a.privateKey, "base64url"));
    expect(e.getPublicKey().equals(pub)).toBe(true);
    expect(vapidKeys({})).toBeNull();
  });
});
