// Stops a run that is not on the current tip of `main`. "Re-run all jobs" keeps the old commit but
// gets a new revision, so it would publish old content as the newest and lift revocations.
//
//   GITHUB_SHA=… node scripts/check-current-main.mjs
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { CatalogError, ROOT } from "./lib/catalog.mjs";

export function checkCurrentMain(cwd, sha) {
  if (!sha) throw new CatalogError("GITHUB_SHA is not set");
  const args = ["ls-remote", "origin", "refs/heads/main"];
  const tip = execFileSync("git", args, { cwd, encoding: "utf8" }).split(/\s/)[0];
  if (!tip) throw new CatalogError("origin has no main branch");
  if (tip !== sha) {
    throw new CatalogError(`this run is on ${sha}, but main is at ${tip}; start a new run, do not re-run this one`);
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    checkCurrentMain(ROOT, process.env.GITHUB_SHA);
  } catch (error) {
    console.error(`FAIL: ${error.message}`);
    process.exitCode = 1;
  }
}
