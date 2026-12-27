// Builds the unsigned catalogue of one channel. Needs no secret.
//
//   node scripts/build-catalog.mjs --channel nightly --out catalog.json
//     [--pauses pauses.json]     paused sources, from `pause-state.mjs read`
//     [--gateway https://…]      check every web release against this gateway
//     [--started-at 1700000000000] when the run began, before it read the pauses
//     [--offline]                skip the family sites (pausing must work while one is down)
import { appendFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

import {
  buildDocument,
  canonicalText,
  CatalogError,
  channelBundleUrl,
  readJson,
  readRelease,
  readSources,
  sha256,
} from "./lib/catalog.mjs";
import { checkGateway, checkLive } from "./lib/live.mjs";

async function runChecks({ channel, offline, gateway }) {
  const listed = readSources().filter((source) => source.channels[channel]);
  const checks = listed.flatMap((source) => {
    const { release, webReleases } = source.channels[channel];
    return [
      ...(offline
        ? []
        : [checkLive(source, readRelease(source.id, release), undefined, channelBundleUrl(source, channel))]),
      ...(gateway ? webReleases.map((version) => checkGateway(source, version, gateway)) : []),
    ];
  });
  const results = await Promise.allSettled(checks);
  const failures = results.filter(({ status }) => status === "rejected");
  if (failures.length > 0) {
    throw new CatalogError(failures.map(({ reason }) => reason.message).join("\n"));
  }
  return results.map(({ value }) => value).filter(Boolean);
}

function summary(document, digest, warnings) {
  const rows = document.sources.map(({ id, status, descriptor, webReleases, pausedReason }) => {
    const state = pausedReason ? `paused: ${pausedReason.en.replaceAll("|", "\\|").replaceAll("\n", " ")}` : status;
    return `| ${id} | ${descriptor.version} | ${state} | ${webReleases.length || "no"} |`;
  });
  return [
    `### ${document.channel} catalogue, revision ${document.revision}`,
    "",
    "| Source | Version | Status | Web releases |",
    "| --- | --- | --- | --- |",
    ...rows,
    "",
    `Unsigned document: \`${digest}\``,
    ...warnings.map((warning) => `\n> Warning: ${warning}`),
    "",
  ].join("\n");
}

async function main() {
  const { values } = parseArgs({
    options: {
      channel: { type: "string" },
      out: { type: "string" },
      pauses: { type: "string" },
      gateway: { type: "string" },
      "started-at": { type: "string" },
      offline: { type: "boolean", default: false },
    },
  });
  if (!values.out) throw new CatalogError("--out is required");
  const startedAt = Number(values["started-at"] ?? Date.now());
  if (!Number.isSafeInteger(startedAt)) throw new CatalogError("--started-at must be milliseconds");
  const pauses = values.pauses ? readJson(values.pauses) : {};
  const document = buildDocument({ channel: values.channel, pauses, startedAt });
  const warnings = await runChecks(values);
  const unused = Object.keys(pauses[values.channel] ?? {}).filter(
    (id) => !document.sources.some((source) => source.id === id),
  );
  if (unused.length > 0) warnings.push(`paused but not listed: ${unused.join(", ")}`);

  const text = canonicalText(document);
  const digest = sha256(text);
  writeFileSync(values.out, text);
  const report = summary(document, digest, warnings);
  console.log(report);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `digest=${digest}\n`);
}

try {
  await main();
} catch (error) {
  console.error(`FAIL: ${error instanceof CatalogError ? error.message : error.stack}`);
  process.exitCode = 1;
}
