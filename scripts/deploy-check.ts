/**
 * pnpm deploy:check [--wait] [--sha <commit>]
 * Is this commit live on production? Asks Vercel's API about luxel-crm's production deployments and checks that
 * the live site answers. Exit code 0 only when it's live. Read-only: never deploys or changes anything.
 * Token: VERCEL_TOKEN, else the cloud session's proxy supplies it for the placeholder.
 */
import { execSync } from "node:child_process";
import { deployVerdict, type VercelDeployment } from "../src/lib/deploy-check";

const PROJECT = process.env.VERCEL_PROJECT ?? "luxel-crm";
const SITE = process.env.CRM_URL ?? "https://luxel-crm.vercel.app";
const TOKEN = process.env.VERCEL_TOKEN ?? "placeholdertoken";
const args = process.argv.slice(2);
const wait = args.includes("--wait");
const shaArg = args[args.indexOf("--sha") + 1];
const sha = args.includes("--sha") && shaArg ? shaArg : execSync("git rev-parse HEAD", { encoding: "utf8" }).trim();

async function deployments(): Promise<VercelDeployment[]> {
  const r = await fetch(`https://api.vercel.com/v6/deployments?app=${encodeURIComponent(PROJECT)}&target=production&limit=20`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
  });
  if (r.status === 401 || r.status === 403) throw new Error(`Vercel API refused the token (${r.status}). Set VERCEL_TOKEN, or save a token for api.vercel.com in the session's environment.`);
  if (!r.ok) throw new Error(`Vercel API error ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const j = (await r.json()) as { deployments?: VercelDeployment[] };
  return j.deployments ?? [];
}

async function siteAnswers(): Promise<string | null> {
  try {
    const r = await fetch(`${SITE}/login`, { redirect: "manual" });
    return r.status < 500 ? null : `${SITE} answered ${r.status}`;
  } catch (e) {
    return `${SITE} didn't answer: ${(e as Error).message}`;
  }
}

async function main() {
  let remotes = "";
  try {
    remotes = execSync(`git branch -r --contains ${sha}`, { stdio: "pipe", encoding: "utf8" }).trim();
  } catch {
    // unknown commit locally: treated like not pushed
  }
  if (!remotes) console.warn(`Note: ${sha.slice(0, 7)} isn't on any remote branch you've fetched. Git-triggered deploys need a push.`);

  const deadline = Date.now() + 8 * 60_000;
  for (;;) {
    const v = deployVerdict(await deployments(), sha);
    if (v.status === "building" && wait && Date.now() < deadline) {
      console.log(`… still ${v.deployment.state?.toLowerCase() ?? "building"} (${v.deployment.url}); checking again in 20s`);
      await new Promise((r) => setTimeout(r, 20_000));
      continue;
    }
    if (v.status === "live") {
      const down = await siteAnswers();
      if (down) {
        console.error(`✗ Deployed, but the site isn't answering: ${down}`);
        process.exit(1);
      }
    }
    console[v.status === "live" ? "log" : "error"](`${v.status === "live" ? "✓" : "✗"} ${v.message}`);
    process.exit(v.status === "live" ? 0 : 1);
  }
}

main().catch((e) => {
  console.error(`✗ Couldn't check the deploy: ${(e as Error).message}`);
  process.exit(2);
});
