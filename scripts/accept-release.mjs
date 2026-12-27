// Saves the live release of a source, so a pull request shows exactly what will be published.
//
//   node scripts/accept-release.mjs <id> [--url https://...]
//
// Then set the version under `channels` in sources/<id>.json.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { canonicalText, CatalogError, readJson, releasePath, ROOT } from "./lib/catalog.mjs";
import { fetchBundle } from "./lib/live.mjs";

try {
  const id = process.argv[2];
  const urlFlagIndex = process.argv.indexOf("--url");
  const urlOverride = urlFlagIndex !== -1 ? process.argv[urlFlagIndex + 1] : undefined;
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(id ?? "")) throw new CatalogError("usage: accept-release.mjs <id> [--url https://...]");
  // Not readSources(): a new source file names a release that is not saved yet.
  const source = readJson(join(ROOT, "sources", `${id}.json`));
  const release = await fetchBundle(source, undefined, urlOverride ?? source.bundleUrl);
  const { version, digest } = release.descriptor;
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new CatalogError(`unexpected version ${version}`);
  const path = releasePath(id, version);
  if (existsSync(path) && canonicalText(readJson(path)) !== canonicalText(release)) {
    throw new CatalogError(`${id} ${version} was already accepted with other content`);
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(release, null, 2)}\n`);
  console.log(`${id} ${version} ${digest}`);
} catch (error) {
  console.error(`FAIL: ${error instanceof CatalogError ? error.message : error.stack}`);
  process.exitCode = 1;
}
