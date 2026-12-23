import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import {
  buildDocument,
  canonicalText,
  catalogSigningBytes,
  isCatalogSignedBy,
  publisherFingerprint,
  rawPublicKey,
  readJson,
  readRelease,
  readSources,
  ROOT,
  sha256,
} from "./lib/catalog.mjs";
import { checkGateway, checkLive } from "./lib/live.mjs";
import { changePauses, readPauses, savePauses } from "./pause-state.mjs";
import { publish } from "./publish-catalog.mjs";

const NOW = Date.UTC(2027, 0, 4, 10);
const NO_PAUSES = { stable: {}, nightly: {} };
const REASON = { en: "Down for now", es: "Caída por ahora" };

const scratch = mkdtempSync(join(tmpdir(), "catalog-"));
after(() => rmSync(scratch, { recursive: true }));

/** A copy of the data files, changed by `edit(source)` on asurascans. */
function rootWith(edit) {
  const root = mkdtempSync(join(scratch, "root-"));
  for (const name of ["sources", "releases", "revocations.json", "catalog-keys.json"]) {
    cpSync(join(ROOT, name), join(root, name), { recursive: true });
  }
  const path = join(root, "sources/asurascans.json");
  const source = readJson(path);
  edit(source, root);
  writeFileSync(path, JSON.stringify(source));
  return root;
}
const build = (options) =>
  buildDocument({ channel: "stable", pauses: NO_PAUSES, startedAt: NOW, ...options });
const entry = (document, id = "asurascans") => document.sources.find((source) => source.id === id);

test("signs like the app: the example made for the app's own tests verifies", () => {
  const golden = readJson(join(ROOT, "scripts/fixtures/golden-source-catalog.json"));
  const bytes = catalogSigningBytes(golden.envelope);
  assert.equal(sha256(bytes, "base64url"), golden.signingTextDigest);
  assert.ok(isCatalogSignedBy(golden.envelope, golden.catalogPublicKey));
  assert.ok(!isCatalogSignedBy({ ...golden.envelope, revision: 43 }, golden.catalogPublicKey));
});

test("a source is listed with its accepted release and web approval", () => {
  const document = build();
  assert.equal(document.revision, NOW / 1000);
  assert.equal(document.keyId, "mangaverse-catalog-v1");
  const { descriptor } = readRelease("asurascans", "1.0.0");
  const listed = entry(document);
  assert.deepEqual(listed.descriptor, descriptor);
  assert.deepEqual(listed.platforms, ["desktop", "web"]);
  assert.equal(listed.webReleases[0].recipeDigest, descriptor.digest);
  assert.deepEqual(entry(document, "remanga").platforms, ["desktop"]);
  assert.ok(!("channels" in listed) && !("gateway" in listed));
});

test("a pause keeps the source listed and reaches only its channel", () => {
  const pauses = { ...NO_PAUSES, stable: { asurascans: REASON } };
  const paused = entry(build({ pauses }));
  assert.equal(paused.status, "paused");
  assert.deepEqual(paused.pausedReason, REASON);
  assert.equal(entry(build({ pauses, channel: "nightly" })).status, "available");
});

test("a draft goes to nightly only and stops the stable build", () => {
  const nightly = rootWith((source) => {
    source.channels = { nightly: { ...source.channels.nightly, status: "draft" } };
  });
  assert.equal(entry(build({ root: nightly })), undefined);
  assert.equal(entry(build({ root: nightly, channel: "nightly" })).status, "draft");
  const stable = rootWith((source) => (source.channels.stable.status = "draft"));
  assert.throws(() => build({ root: stable }), /a draft cannot be in the stable catalogue/);
});

test("mistakes in the files stop the build", () => {
  const cases = [
    [(source) => (source.minAge = 18), /unknown field minAge/],
    [(source) => (source.channels.beta = source.channels.stable), /unknown field beta/],
    [(source) => delete source.pitch, /missing pitch/],
    [(source) => (source.id = "other"), /the id must be the file name/],
    [(source) => (source.channels.stable.release = "9.9.9"), /cannot read .*9\.9\.9/],
    [(source) => (source.gateway = {}), /no gateway entry for 1\.0\.0/],
    [(source) => (source.channels.stable.status = "paused"), /use the Pause workflow/],
  ];
  for (const [edit, message] of cases) {
    assert.throws(() => build({ root: rootWith(edit) }), message);
  }
});

test("an altered release file is refused", () => {
  const root = rootWith((_source, copy) => {
    const path = join(copy, "releases/asurascans/1.0.0.json");
    const release = readJson(path);
    release.descriptor.declaredDomains.push("evil.example");
    writeFileSync(path, JSON.stringify(release));
  });
  assert.throws(() => build({ root }), /not signed by a key of its own bundle/);
});

test("directory.json and sources describe the same families", () => {
  const families = readJson(join(ROOT, "directory.json")).filter((family) => family.official);
  const listed = families.flatMap((family) =>
    family.providers.map((provider) => ({ family, provider })),
  );
  const sources = readSources().filter((source) => source.channels.stable);
  assert.deepEqual(
    listed.map(({ provider }) => provider.id).sort(),
    sources.map((source) => source.id),
  );
  for (const { family, provider } of listed) {
    const source = sources.find((item) => item.id === provider.id);
    assert.equal(source.bundleUrl, provider.installUrl);
    const { descriptor, publisherKeys } = readRelease(provider.id, provider.version);
    assert.deepEqual(descriptor.languages, provider.languages);
    assert.equal(publisherFingerprint(publisherKeys[0]), family.fingerprintFull);
    const web = source.channels.stable.webReleases.length > 0;
    assert.equal(web, family.platforms.includes("web"), provider.id);
  }
});

test("every accepted release belongs to a source", () => {
  const ids = new Set(readSources().map((source) => source.id));
  assert.deepEqual(
    readdirSync(join(ROOT, "releases")).filter((id) => !ids.has(id)),
    [],
  );
});

// --- Live checks ---------------------------------------------------------------------------------

/** A family with its own key, so tests can sign new releases. */
function family(change = {}) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const recipe = {
    id: "asurascans",
    version: "1.1.0",
    domains: ["a.example"],
    languages: ["en"],
    capabilities: ["search"],
    contentFlags: { nsfw: false },
    ...change.recipe,
  };
  const descriptor = {
    providerId: "asurascans",
    publisherId: "test",
    keyId: "test-key",
    version: "1.1.0",
    revision: 2,
    digest: sha256(canonicalText(recipe)),
    declaredDomains: ["a.example"],
    languages: ["en"],
    operations: ["search"],
    contentFlags: { nsfw: false },
    ...change.descriptor,
  };
  const text = `mangaverse.descriptor.v2\n${canonicalText(descriptor)}`;
  descriptor.signature = sign(null, Buffer.from(text), privateKey).toString("base64url");
  const publisherKeys = [
    { keyId: "test-key", publisherId: "test", algorithm: "Ed25519", publicKey: rawPublicKey(publicKey), status: "active" },
  ];
  return { descriptor, publisherKeys, recipe };
}
const serve = (body, status = 200) => async () => Response.json(body, { status });
const source = readSources().find(({ id }) => id === "asurascans");
const accepted = ({ descriptor, publisherKeys }) => ({ descriptor, publisherKeys });

test("the live bundle must be the accepted release, or a newer one", async () => {
  const bundle = family();
  assert.equal(await checkLive(source, accepted(bundle), serve(bundle)), null);

  const older = accepted(family({ descriptor: { revision: 1 } }));
  assert.match(await checkLive(source, older, serve(bundle)), /1\.1\.0 is live/);

  const other = accepted(family());
  await assert.rejects(checkLive(source, other, serve(bundle)), /differs from releases/);
  await assert.rejects(checkLive(source, other, serve({}, 500)), /HTTP 500/);
});

test("a live recipe that its descriptor does not cover is refused", async () => {
  const swapped = family();
  swapped.recipe = { ...swapped.recipe, domains: ["evil.example"] };
  await assert.rejects(checkLive(source, accepted(swapped), serve(swapped)), /does not match/);
  // Signed over a recipe that asks for more than the descriptor says.
  const wider = family({ recipe: { domains: ["a.example", "evil.example"] } });
  await assert.rejects(checkLive(source, accepted(wider), serve(wider)), /does not match/);
});

test("a web release must be the policy the gateway serves", async () => {
  const { version, digest, revision } = source.gateway["1.0.0"];
  const policy = { providerId: "asurascans", version, digest, revision, enabled: true };
  const urls = [];
  const gateway = (changes) => async (url) => {
    urls.push(url);
    return Response.json({ entry: { ...policy, ...changes } });
  };
  const check = (fetchImpl) => checkGateway(source, "1.0.0", "https://gateway.example", fetchImpl);
  await check(gateway({}));
  assert.deepEqual(urls, ["https://gateway.example/registry/asurascans/1"]);
  await assert.rejects(check(gateway({ digest: "0".repeat(64) })), /another policy/);
  await assert.rejects(check(gateway({ enabled: false })), /another policy/);
  await assert.rejects(check(serve({ error: "not_found" }, 404)), /HTTP 404/);
});

// --- Pausing -------------------------------------------------------------------------------------

const PAUSE = {
  action: "pause",
  channel: "stable",
  source: "asurascans",
  reasonEn: REASON.en,
  reasonEs: REASON.es,
};

test("a pause needs a listed source and a reason the app can show", () => {
  const change = (fields) => changePauses(NO_PAUSES, { ...PAUSE, ...fields }, readSources());
  assert.deepEqual(change({}).stable, { asurascans: REASON });
  assert.throws(() => change({ source: "nope" }), /not available on stable/);
  assert.throws(() => change({ channel: "beta" }), /not available on beta/);
  assert.throws(() => change({ reasonEs: " " }), /reason_es/);
  assert.throws(() => change({ reasonEn: "x".repeat(301) }), /reason_en/);
  assert.throws(() => change({ reasonEn: "a\u202eb" }), /reason_en/);
  assert.throws(() => change({ action: "resume" }), /is not paused/);
});

test("pauses are kept on their own branch until the source is resumed", () => {
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  const origin = mkdtempSync(join(scratch, "origin-"));
  const clone = mkdtempSync(join(scratch, "clone-"));
  git(origin, "init", "--quiet", "--bare");
  git(clone, "init", "--quiet");
  git(clone, "remote", "add", "origin", origin);
  git(clone, "config", "user.name", "Test");
  git(clone, "config", "user.email", "test@example.test");
  assert.deepEqual(readPauses(clone), { parent: null, pauses: NO_PAUSES });

  savePauses(clone, PAUSE, readSources());
  savePauses(clone, { ...PAUSE, source: "remanga" }, readSources());
  assert.deepEqual(Object.keys(readPauses(clone).pauses.stable), ["asurascans", "remanga"]);
  savePauses(clone, { ...PAUSE, action: "resume" }, readSources());
  assert.deepEqual(readPauses(clone).pauses, { stable: { remanga: REASON }, nightly: {} });
  assert.equal(git(origin, "rev-list", "--count", "catalog-state"), "3");

  // Unreachable is not the same as "nothing is paused".
  git(clone, "remote", "set-url", "origin", join(scratch, "gone"));
  assert.throws(() => readPauses(clone));
});

test("the pause form offers every source", () => {
  const workflow = readFileSync(join(ROOT, ".github/workflows/pause.yml"), "utf8");
  const options = workflow.match(/source:\n\s+type: choice\n\s+options: \[(.*)\]/)[1].split(", ");
  assert.deepEqual(options, readSources().map(({ id }) => id));
});

// --- Publishing ----------------------------------------------------------------------------------

const signer = generateKeyPairSync("ed25519");
const PEM = signer.privateKey.export({ type: "pkcs8", format: "pem" });
const KEYS = { stable: { keyId: "mangaverse-catalog-v1", publicKey: rawPublicKey(signer.publicKey) } };
const ENV = {
  CATALOG_SIGNING_KEY: PEM,
  SUPABASE_URL: "https://project.example.test",
  SUPABASE_SERVICE_ROLE_KEY: "service-secret",
};

async function runPublish(overrides = {}) {
  const requests = [];
  const text = canonicalText(build());
  const options = {
    channel: "stable",
    text,
    digest: sha256(text),
    keys: KEYS,
    env: ENV,
    fetchImpl: async (url, init) => {
      requests.push({ url: String(url), init });
      return Response.json({});
    },
    ...overrides,
  };
  const result = await publish(options).catch((error) => error);
  return { result, requests };
}

test("publishing uploads an envelope signed by the channel key", async () => {
  const { result, requests } = await runPublish();
  assert.equal(result, NOW / 1000);
  const [{ url, init }] = requests;
  assert.equal(url, "https://project.example.test/rest/v1/rpc/publish_catalog");
  assert.equal(init.redirect, "error");
  assert.equal(init.headers["Content-Profile"], "sync");
  const body = JSON.parse(init.body);
  assert.equal(body.p_channel, "stable");
  assert.equal(body.p_revision, NOW / 1000);
  const { signature: _signature, ...signed } = JSON.parse(body.p_envelope);
  assert.deepEqual(signed, build());
  assert.ok(isCatalogSignedBy(JSON.parse(body.p_envelope), KEYS.stable.publicKey));
});

test("nothing is uploaded when anything is off", async () => {
  const wrongKey = generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" });
  const nightly = canonicalText(build({ channel: "nightly" }));
  const cases = [
    [{ digest: "0".repeat(64) }, /not the document the build made/],
    [{ text: nightly, digest: sha256(nightly) }, /another channel or key/],
    [{ env: { ...ENV, CATALOG_SIGNING_KEY: wrongKey } }, /is not mangaverse-catalog-v1/],
    [{ env: { ...ENV, CATALOG_SIGNING_KEY: "nope" } }, /not a private key/],
    [{ env: { ...ENV, SUPABASE_URL: "http://project.example.test" } }, /https/],
    [{ env: { ...ENV, SUPABASE_SERVICE_ROLE_KEY: "" } }, /missing.*SUPABASE_SERVICE_ROLE_KEY/],
    [{ channel: "beta" }, /channel must be/],
  ];
  for (const [overrides, message] of cases) {
    const { result, requests } = await runPublish(overrides);
    assert.match(result.message, message);
    assert.equal(requests.length, 0);
  }
});

test("a failed upload says why and shows no secret", async () => {
  const cases = [
    [serve({ code: "SG003", details: "9" }, 400), /newer stable catalogue is already published/],
    [serve({ code: "42501", message: "service-secret" }, 403), /HTTP 403, 42501/],
    [async () => Promise.reject(new Error("service-secret")), /may or may not be published/],
  ];
  for (const [fetchImpl, message] of cases) {
    const { result } = await runPublish({ fetchImpl });
    assert.match(result.message, message);
    assert.ok(!result.message.includes("service-secret"));
  }
});
