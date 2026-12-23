// Runs a built catalogue through the app's own verifier, signed with a throwaway key.
//
//   node scripts/check-with-app.mjs --app <built mangaverse checkout> --file catalog.json
import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { catalogSigningBytes, rawPublicKey, readJson, ROOT, sealCatalog } from "./lib/catalog.mjs";

// The app checks its own revocations and these as one list.
const MAX_REVOKED = 128;

const { values } = parseArgs({ options: { app: { type: "string" }, file: { type: "string" } } });
const load = (path) =>
  import(pathToFileURL(resolve(values.app, "packages/extensions/dist/core", path)).href);
const app = await load("catalog/index.js");
const { OFFICIAL_CATALOG_TRUST_ROOT: shipped } = await load("catalog-trust.js");

const problems = [];
const document = JSON.parse(readFileSync(values.file, "utf8"));
const { channel, keyId } = document;

const ours = readJson(join(ROOT, "catalog-keys.json"))[channel];
const known = app.SOURCE_CATALOG_PUBLIC_KEYS[channel].some(
  (key) => key.keyId === ours.keyId && key.publicKey === ours.publicKey,
);
if (!known) problems.push(`the app does not know the ${channel} key in catalog-keys.json`);
if (app.sourceCatalogSigningText(document) !== catalogSigningBytes(document).toString()) {
  problems.push("the app signs another text for this document");
}

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const keys = {
  stable: [],
  nightly: [],
  [channel]: [{ keyId, role: "active", publicKey: rawPublicKey(publicKey) }],
};
const envelope = sealCatalog(document, privateKey);
const result = await app.verifySourceCatalog(envelope, { channel, keys, floor: null });
if (!result.ok) problems.push(`${result.error.code}: ${result.error.message}`);
else {
  for (const { id, index, message } of result.value.rejected) {
    problems.push(`the app would hide ${id ?? `source ${index}`}: ${message}`);
  }
}

const revoked = {
  keys: [
    ...(shipped.revokedKeys ?? []),
    ...document.revokedKeys,
    ...document.publisherKeys.filter((key) => key.status === "revoked").map((key) => key.keyId),
  ],
  digests: [...(shipped.revokedDigests ?? []), ...document.revokedDigests],
};
for (const [what, list] of Object.entries(revoked)) {
  const { size } = new Set(list);
  if (size > MAX_REVOKED) problems.push(`${size} revoked ${what}; the app accepts ${MAX_REVOKED}`);
  else if (size >= 100) console.log(`::warning::${size} of ${MAX_REVOKED} revoked ${what} are used`);
}

if (problems.length > 0) {
  console.error(problems.map((problem) => `FAIL: ${problem}`).join("\n"));
  process.exitCode = 1;
} else {
  console.log(`The app accepts the ${channel} catalogue with ${document.sources.length} sources.`);
}
