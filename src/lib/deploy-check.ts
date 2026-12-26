/**
 * "Is this commit live?" Pure decision over Vercel's production deployments for the project.
 * Used by `pnpm deploy:check` (scripts/deploy-check.ts); a push alone is never reported as a deploy.
 */

export interface VercelDeployment {
  uid: string;
  url: string;
  state?: string; // READY | BUILDING | QUEUED | INITIALIZING | ERROR | CANCELED
  readyState?: string;
  target?: string | null;
  created: number;
  aliasAssigned?: number | boolean | null;
  meta?: { githubCommitSha?: string; gitCommitSha?: string } | null;
}

export type DeployVerdict =
  | { status: "live"; deployment: VercelDeployment; message: string }
  | { status: "building"; deployment: VercelDeployment; message: string }
  | { status: "failed"; deployment: VercelDeployment; message: string }
  | { status: "behind"; deployment: VercelDeployment; message: string }
  | { status: "missing"; message: string };

const PENDING = new Set(["BUILDING", "QUEUED", "INITIALIZING"]);
const FAILED = new Set(["ERROR", "CANCELED"]);

const shaOf = (d: VercelDeployment) => d.meta?.githubCommitSha ?? d.meta?.gitCommitSha ?? null;
const stateOf = (d: VercelDeployment) => (d.state ?? d.readyState ?? "").toUpperCase();
const short = (sha: string) => sha.slice(0, 7);

/**
 * Decide whether `sha` is what production serves.
 * `deployments` may be in any order; only production deployments count.
 */
export function deployVerdict(deployments: VercelDeployment[], sha: string): DeployVerdict {
  const prod = deployments.filter((d) => d.target === "production").sort((a, b) => b.created - a.created);
  const mine = prod.filter((d) => shaOf(d) === sha);
  const latestMine = mine[0];
  // the live deployment is the newest READY one with its alias assigned
  const live = prod.find((d) => stateOf(d) === "READY" && !!d.aliasAssigned);

  if (live && shaOf(live) === sha) {
    return { status: "live", deployment: live, message: `${short(sha)} is live (${live.url}).` };
  }
  if (latestMine && PENDING.has(stateOf(latestMine))) {
    return { status: "building", deployment: latestMine, message: `${short(sha)} is ${stateOf(latestMine).toLowerCase()} (${latestMine.url}). Run again with --wait, or check back in a few minutes.` };
  }
  if (latestMine && FAILED.has(stateOf(latestMine))) {
    return { status: "failed", deployment: latestMine, message: `${short(sha)} deploy ${stateOf(latestMine).toLowerCase()} (${latestMine.url}). Read its build log in Vercel, fix, and deploy again.` };
  }
  if (latestMine && stateOf(latestMine) === "READY" && live) {
    // built fine but production points at another deployment (e.g. a newer commit, or a rollback)
    const liveSha = shaOf(live);
    return { status: "behind", deployment: live, message: `${short(sha)} built, but production serves ${liveSha ? short(liveSha) : "another deployment"} (${live.url}). Promote ${latestMine.url} or deploy again.` };
  }
  if (live) {
    const liveSha = shaOf(live);
    return { status: "behind", deployment: live, message: `No production deployment for ${short(sha)}. Production serves ${liveSha ? short(liveSha) : "an unknown commit"}. Deploy with: npx -y vercel@latest deploy --prod --yes --token placeholdertoken` };
  }
  return { status: "missing", message: `No ready production deployment found, and none for ${short(sha)}. Deploy with: npx -y vercel@latest deploy --prod --yes --token placeholdertoken` };
}
