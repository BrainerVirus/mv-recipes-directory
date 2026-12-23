// The paused sources, in pauses.json on the `catalog-state` branch. They live outside `main`, which
// only accepts pull requests, so a pause takes one step and later publishes keep it.
//
//   node scripts/pause-state.mjs init     creates the branch; by hand, once
//   node scripts/pause-state.mjs read --out pauses.json [--allow-missing]
//   ACTION=pause|resume CHANNEL=… SOURCE=… REASON_EN=… REASON_ES=… node scripts/pause-state.mjs set
import { execFileSync } from "node:child_process";
import { realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { CatalogError, isObject, readSources, ROOT } from "./lib/catalog.mjs";

const REF = "refs/heads/catalog-state";
const FILE = "pauses.json";
const ATTEMPTS = 3;
const NO_PAUSES = { stable: {}, nightly: {} };

function git(cwd, args, input) {
  return execFileSync("git", args, {
    cwd,
    input,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "inherit"],
  }).trim();
}

function branchTip(cwd) {
  return git(cwd, ["ls-remote", "origin", REF]).split(/\s/)[0] || null;
}

/**
 * A failed lookup or a missing branch throws: treating it as "nothing is paused" would lift every
 * pause. Only a run that publishes nothing may pass `allowMissing`.
 */
export function readPauses(cwd, { allowMissing = false } = {}) {
  const parent = branchTip(cwd);
  if (!parent && allowMissing) return { parent, pauses: NO_PAUSES };
  if (!parent) {
    throw new CatalogError(
      "the catalog-state branch is missing. If it was deleted, restore it; if it never existed, see Settings in the README",
    );
  }
  git(cwd, ["fetch", "--quiet", "--no-tags", "--depth=1", "origin", parent]);
  const pauses = JSON.parse(git(cwd, ["show", `${parent}:${FILE}`]));
  if (!isObject(pauses?.stable) || !isObject(pauses.nightly)) {
    throw new CatalogError(`${FILE} on catalog-state is damaged`);
  }
  return { parent, pauses };
}

/** The app's rule for plain text. A bad reason would otherwise block every later publish. */
function checkReason(text, name) {
  const value = (text ?? "").trim();
  if (value.length === 0 || value.length > 300 || /[\p{Cc}\p{Bidi_Control}]/u.test(value)) {
    throw new CatalogError(`${name} must be one line of 1 to 300 characters`);
  }
  return value;
}

export function changePauses(pauses, { action, channel, source, reasonEn, reasonEs }, sources) {
  const listing = sources.find((item) => item.id === source)?.channels[channel];
  if (action === "resume") {
    if (!pauses[channel]?.[source]) throw new CatalogError(`${source} is not paused on ${channel}`);
    const { [source]: _resumed, ...rest } = pauses[channel];
    return { ...pauses, [channel]: rest };
  }
  if (action !== "pause") throw new CatalogError("the action must be pause or resume");
  if (listing?.status !== "available") {
    throw new CatalogError(`${source} is not available on ${channel}`);
  }
  const reason = { en: checkReason(reasonEn, "reason_en"), es: checkReason(reasonEs, "reason_es") };
  return { ...pauses, [channel]: { ...pauses[channel], [source]: reason } };
}

/** The lease refuses the push when the branch moved, or exists although `parent` is null. */
function pushPauses(cwd, { parent, pauses, message }) {
  const blob = git(cwd, ["hash-object", "-w", "--stdin"], `${JSON.stringify(pauses, null, 2)}\n`);
  const tree = git(cwd, ["mktree"], `100644 blob ${blob}\t${FILE}\n`);
  const commit = git(cwd, ["commit-tree", tree, ...(parent ? ["-p", parent] : []), "-m", message]);
  git(cwd, ["push", "--quiet", `--force-with-lease=${REF}:${parent ?? ""}`, "origin", `${commit}:${REF}`]);
}

export function initPauses(cwd) {
  if (branchTip(cwd)) throw new CatalogError("the catalog-state branch already exists");
  pushPauses(cwd, { parent: null, pauses: NO_PAUSES, message: "chore: start with nothing paused" });
}

export function savePauses(cwd, change, sources) {
  for (let attempt = 1; ; attempt += 1) {
    const { parent, pauses } = readPauses(cwd);
    const next = changePauses(pauses, change, sources);
    const message = `chore: ${change.action} ${change.source} on ${change.channel}`;
    try {
      pushPauses(cwd, { parent, pauses: next, message });
      return;
    } catch (error) {
      if (attempt === ATTEMPTS) throw error;
    }
  }
}

function main(argv) {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { out: { type: "string" }, "allow-missing": { type: "boolean" } },
  });
  const command = positionals.join(" ");
  if (command === "init") {
    initPauses(ROOT);
  } else if (command === "read" && values.out) {
    const { parent, pauses } = readPauses(ROOT, { allowMissing: values["allow-missing"] });
    if (!parent) console.log("::warning::There is no catalog-state branch. A publish would stop here.");
    writeFileSync(values.out, JSON.stringify(pauses));
  } else if (command === "set") {
    const { ACTION, CHANNEL, SOURCE, REASON_EN, REASON_ES } = process.env;
    const change = {
      action: ACTION,
      channel: CHANNEL,
      source: SOURCE,
      reasonEn: REASON_EN,
      reasonEs: REASON_ES,
    };
    savePauses(ROOT, change, readSources());
  } else {
    throw new CatalogError("usage: pause-state.mjs init | read --out <file> [--allow-missing] | set");
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`FAIL: ${error.message}`);
    process.exitCode = 1;
  }
}
