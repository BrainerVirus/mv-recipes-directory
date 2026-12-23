// Signs a built catalogue and uploads it. The only script that sees a secret, so it has no
// dependencies and never prints a value it was given.
//
//   node scripts/publish-catalog.mjs --channel nightly --file catalog.json --digest <sha256>
//
// Environment: CATALOG_SIGNING_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and the public
// STABLE_SUPABASE_URL, which keeps nightly away from the stable project.
import { createPrivateKey } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import {
  CatalogError,
  CHANNELS,
  isCatalogSignedBy,
  MAX_ENVELOPE_BYTES,
  rawPublicKey,
  readJson,
  ROOT,
  sealCatalog,
  sha256,
} from "./lib/catalog.mjs";

const REQUIRED = [
  "CATALOG_SIGNING_KEY",
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "STABLE_SUPABASE_URL",
];

function readSigningKey(pem) {
  try {
    return createPrivateKey(pem);
  } catch {
    throw new CatalogError("CATALOG_SIGNING_KEY is not a private key");
  }
}

function seal(text, { channel, digest, key, pem }) {
  if (sha256(text) !== digest) throw new CatalogError("this is not the document the build made");
  const document = JSON.parse(text);
  if (document.channel !== channel || document.keyId !== key.keyId) {
    throw new CatalogError("the document belongs to another channel or key");
  }
  const privateKey = readSigningKey(pem);
  if (rawPublicKey(privateKey) !== key.publicKey) {
    throw new CatalogError(`CATALOG_SIGNING_KEY is not ${key.keyId}`);
  }
  const envelope = sealCatalog(document, privateKey);
  if (Buffer.byteLength(envelope) > MAX_ENVELOPE_BYTES) {
    throw new CatalogError("the catalogue is larger than 512 KB");
  }
  if (!isCatalogSignedBy(JSON.parse(envelope), key.publicKey)) {
    throw new CatalogError("the new signature does not verify");
  }
  return { envelope, revision: document.revision };
}

function checkProject(channel, env) {
  const [host, stableHost] = ["SUPABASE_URL", "STABLE_SUPABASE_URL"].map((name) => {
    const url = URL.canParse(env[name]) ? new URL(env[name]) : null;
    if (url?.protocol !== "https:") throw new CatalogError(`${name} must be an https address`);
    return url.host;
  });
  if (channel === "stable" && host !== stableHost) {
    throw new CatalogError("SUPABASE_URL is not the stable project in STABLE_SUPABASE_URL");
  }
  if (channel !== "stable" && host === stableHost) {
    throw new CatalogError("nightly needs its own Supabase project; this is the stable one");
  }
}

async function upload({ envelope, revision }, { channel, url, serviceKey, fetchImpl }) {
  let response;
  try {
    response = await fetchImpl(new URL("/rest/v1/rpc/publish_catalog", url), {
      method: "POST",
      // The service key must never follow a redirect to another origin.
      redirect: "error",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Profile": "sync",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ p_channel: channel, p_revision: revision, p_envelope: envelope }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new CatalogError(
      `no answer from Supabase, so revision ${revision} may or may not be published; start a new run`,
    );
  }
  if (response.ok) return;
  const code = (await response.json().catch(() => null))?.code;
  if (code === "SG003") {
    throw new CatalogError(`a newer ${channel} catalogue is already published; start a new run`);
  }
  throw new CatalogError(
    `publish_catalog failed (HTTP ${response.status}${/^\w{1,10}$/.test(code ?? "") ? `, ${code}` : ""})`,
  );
}

export async function publish({ channel, text, digest, keys, env, fetchImpl }) {
  if (!CHANNELS.includes(channel)) throw new CatalogError("channel must be stable or nightly");
  const missing = REQUIRED.filter((name) => !env[name]);
  if (missing.length > 0) throw new CatalogError(`missing in this environment: ${missing.join(", ")}`);
  checkProject(channel, env);
  const sealed = seal(text, { channel, digest, key: keys[channel], pem: env.CATALOG_SIGNING_KEY });
  await upload(sealed, {
    channel,
    url: env.SUPABASE_URL,
    serviceKey: env.SUPABASE_SERVICE_ROLE_KEY,
    fetchImpl,
  });
  return sealed.revision;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    const { values } = parseArgs({
      options: {
        channel: { type: "string" },
        file: { type: "string" },
        digest: { type: "string" },
      },
    });
    const revision = await publish({
      ...values,
      text: readFileSync(values.file ?? "", "utf8"),
      keys: readJson(join(ROOT, "catalog-keys.json")),
      env: process.env,
      fetchImpl: fetch,
    });
    console.log(`Published ${values.channel} revision ${revision}.`);
  } catch (error) {
    // An unexpected error could quote its input, so only our own messages are printed.
    console.error(`FAIL: ${error instanceof CatalogError ? error.message : "unexpected failure"}`);
    process.exitCode = 1;
  }
}
