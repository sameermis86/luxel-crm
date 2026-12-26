import { describe, it, expect } from "vitest";
import { deployVerdict, type VercelDeployment } from "@/lib/deploy-check";

const A = "a".repeat(40), B = "b".repeat(40), C = "c".repeat(40);
const d = (sha: string, state: string, created: number, alias = state === "READY", target: string | null = "production"): VercelDeployment => ({
  uid: `dpl_${sha[0]}${created}`,
  url: `luxel-${sha[0]}${created}.vercel.app`,
  state,
  target,
  created,
  aliasAssigned: alias ? created + 1 : null,
  meta: { githubCommitSha: sha },
});

describe("deployVerdict", () => {
  it("live when the newest ready, aliased production deployment is this commit", () => {
    expect(deployVerdict([d(B, "READY", 1), d(A, "READY", 2)], A)).toMatchObject({ status: "live" });
  });
  it("building while this commit's deployment is queued or building", () => {
    expect(deployVerdict([d(B, "READY", 1), d(A, "BUILDING", 2)], A)).toMatchObject({ status: "building" });
    expect(deployVerdict([d(B, "READY", 1), d(A, "QUEUED", 2)], A).message).toMatch(/--wait/);
  });
  it("failed when this commit's deployment errored or was canceled", () => {
    const v = deployVerdict([d(B, "READY", 1), d(A, "ERROR", 2)], A);
    expect(v.status).toBe("failed");
    expect(v.message).toMatch(/build log/);
  });
  it("missing deployment for this commit is never reported as live (the Dec 26 case: pushed, no deploy)", () => {
    const v = deployVerdict([d(B, "READY", 1)], A);
    expect(v.status).toBe("behind");
    expect(v.message).toContain("No production deployment for aaaaaaa");
    expect(v.message).toContain("vercel@latest deploy --prod");
  });
  it("behind when this commit built but production serves another deployment", () => {
    const v = deployVerdict([d(A, "READY", 1, false), d(C, "READY", 2)], A);
    expect(v.status).toBe("behind");
    expect(v.message).toContain("production serves ccccccc");
  });
  it("ignores preview deployments and handles nothing at all", () => {
    expect(deployVerdict([d(A, "READY", 5, true, null)], A).status).toBe("missing");
    expect(deployVerdict([], A).status).toBe("missing");
  });
  it("reads the commit from gitCommitSha too (CLI deploys)", () => {
    const cli = { ...d(A, "READY", 3), meta: { gitCommitSha: A } };
    expect(deployVerdict([d(B, "READY", 1), cli], A).status).toBe("live");
  });
});
