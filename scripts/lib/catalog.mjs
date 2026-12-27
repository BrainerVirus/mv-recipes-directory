// The source catalogue: canonical text, signatures and the unsigned document.
// Format: https://github.com/BrainerVirus/mangaverse/blob/main/docs/source-catalog.md
// Node only, no dependencies: the publish job runs this next to the signing key.
import { createHash, createPublicKey, sign, verify } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = fileURLToPath(new URL("../../", import.meta.url));
export const CHANNELS = ["stable", "nightly"];
export const MAX_ENVELOPE_BYTES = 512 * 1024;

const CATALOG_DOMAIN = "mangaverse.catalog.v1";
const DESCRIPTOR_DOMAIN = "mangaverse.descriptor.v2";
const PUBLISHER_KEY_DOMAIN = "mangaverse.publisher-key.v1";

/** A refusal whose message is safe to print. */
export class CatalogError extends Error {}

export function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function sorted(value) {
  if (Array.isArray(value)) return value.map(sorted);
  if (!isObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, entry]) => [key, sorted(entry)]),
  );
}

export function canonicalText(value) {
  return JSON.stringify(sorted(value));
}

export function sha256(text, encoding = "hex") {
  return createHash("sha256").update(text).digest(encoding);
}

function signingBytes(domain, document) {
  const { signature: _signature, ...signed } = document;
  return Buffer.from(`${domain}\n${canonicalText(signed)}`);
}

export function catalogSigningBytes(document) {
  return signingBytes(CATALOG_DOMAIN, document);
}

/** The raw public key of a private or public key object, base64url. */
export function rawPublicKey(key) {
  const publicKey = key.type === "private" ? createPublicKey(key) : key;
  return publicKey.export({ format: "jwk" }).x;
}

function verifies(bytes, publicKey, signature) {
  const key = createPublicKey({
    key: { kty: "OKP", crv: "Ed25519", x: publicKey },
    format: "jwk",
  });
  return verify(null, bytes, key, Buffer.from(signature, "base64url"));
}

export function sealCatalog(document, privateKey) {
  const signature = sign(null, catalogSigningBytes(document), privateKey).toString("base64url");
  return JSON.stringify({ ...document, signature });
}

export function isCatalogSignedBy(envelope, publicKey) {
  return verifies(catalogSigningBytes(envelope), publicKey, envelope.signature);
}

export function publisherFingerprint({ algorithm, keyId, publicKey, publisherId }) {
  const text = canonicalText({ algorithm, keyId, publicKey, publisherId });
  return sha256(`${PUBLISHER_KEY_DOMAIN}\n${text}`, "base64url");
}

/** The key of a family bundle that signed its descriptor. Throws when none did. */
export function descriptorKey({ descriptor, publisherKeys }) {
  const key = publisherKeys?.find(
    (item) => item.keyId === descriptor?.keyId && item.publisherId === descriptor?.publisherId,
  );
  if (!key || !verifies(signingBytes(DESCRIPTOR_DOMAIN, descriptor), key.publicKey, descriptor.signature)) {
    throw new CatalogError("the descriptor is not signed by a key of its own bundle");
  }
  return key;
}

// --- Files -------------------------------------------------------------------------------------

export function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new CatalogError(`cannot read ${path}: ${error.message}`);
  }
}

/**
 * Refuses unknown fields. The app drops them silently, so a typing mistake would otherwise be
 * signed and have no effect. Values are checked by the app's own code (check-with-app.mjs).
 */
function checkFields(value, where, required, optional = []) {
  if (!isObject(value)) throw new CatalogError(`${where} must be an object`);
  const missing = required.filter((field) => !(field in value));
  const unknown = Object.keys(value).filter((key) => ![...required, ...optional].includes(key));
  if (missing.length > 0) throw new CatalogError(`${where}: missing ${missing.join(", ")}`);
  if (unknown.length > 0) throw new CatalogError(`${where}: unknown field ${unknown.join(", ")}`);
}

const EDITORIAL = ["name", "kind", "pitch", "description", "releaseNotes", "publishedAt", "updatedAt"];

function checkSource(source, file) {
  checkFields(source, file, ["id", ...EDITORIAL, "bundleUrl", "channels"], ["palette", "gateway"]);
  if (file !== `${source.id}.json`) throw new CatalogError(`${file}: the id must be the file name`);
  const colours = ["sky", "glow", "light", "mid", "ink"];
  if (source.palette) checkFields(source.palette, `${file} palette`, colours);
  for (const [version, plan] of Object.entries(source.gateway ?? {})) {
    checkFields(plan, `${file} gateway ${version}`, ["revision", "version", "digest"]);
  }
  checkFields(source.channels, `${file} channels`, [], CHANNELS);
  for (const [channel, listing] of Object.entries(source.channels)) {
    const where = `${file} ${channel}`;
    checkFields(listing, where, ["status", "release", "webReleases"], ["bundleUrl"]);
    if (!["available", "draft"].includes(listing.status)) {
      throw new CatalogError(`${where}: status must be available or draft; use the Pause workflow to pause`);
    }
    if (listing.status === "draft" && channel === "stable") {
      throw new CatalogError(`${where}: a draft cannot be in the stable catalogue`);
    }
    if (!Array.isArray(listing.webReleases)) {
      throw new CatalogError(`${where}: webReleases must be a list of versions`);
    }
    if (listing.bundleUrl !== undefined && (typeof listing.bundleUrl !== "string" || !listing.bundleUrl.startsWith("https://"))) {
      throw new CatalogError(`${where}: bundleUrl must be an https URL`);
    }
  }
}

export function readSources(root = ROOT) {
  return readdirSync(join(root, "sources"))
    .filter((file) => file.endsWith(".json"))
    .sort()
    .map((file) => {
      const source = readJson(join(root, "sources", file));
      checkSource(source, file);
      return source;
    });
}

export function releasePath(id, version, root = ROOT) {
  return join(root, "releases", id, `${version}.json`);
}

/** An accepted release: the signed descriptor and public keys of the family bundle. */
export function readRelease(id, version, root = ROOT) {
  const release = readJson(releasePath(id, version, root));
  const { descriptor } = release;
  if (descriptor?.providerId !== id || descriptor.version !== version) {
    throw new CatalogError(`releases/${id}/${version}.json belongs to another release`);
  }
  descriptorKey(release);
  return release;
}

// --- The document ------------------------------------------------------------------------------

export function channelBundleUrl(source, channel) {
  return source.channels[channel]?.bundleUrl ?? source.bundleUrl;
}

function listSource(source, channel, pausedReason, root) {
  const { status, release: version, webReleases } = source.channels[channel];
  const release = readRelease(source.id, version, root);
  const web = webReleases.map((webVersion) => {
    const plan = source.gateway?.[webVersion];
    if (!plan) throw new CatalogError(`${source.id}: no gateway entry for ${webVersion}`);
    return {
      recipeDigest: readRelease(source.id, webVersion, root).descriptor.digest,
      gatewayVersion: plan.version,
      gatewayDigest: plan.digest,
    };
  });
  const entry = {
    id: source.id,
    ...Object.fromEntries(EDITORIAL.map((field) => [field, source[field]])),
    ...(source.palette ? { palette: source.palette } : {}),
    ...(pausedReason ? { status: "paused", pausedReason } : { status }),
    platforms: web.length > 0 ? ["desktop", "web"] : ["desktop"],
    bundleUrl: channelBundleUrl(source, channel),
    descriptor: release.descriptor,
    webReleases: web,
  };
  return { entry, key: descriptorKey(release) };
}

function mergeKeys(keys) {
  const byId = new Map();
  for (const key of keys) {
    const other = byId.get(key.keyId);
    if (other && canonicalText(other) !== canonicalText(key)) {
      throw new CatalogError(`two publisher keys use the id ${key.keyId}`);
    }
    byId.set(key.keyId, key);
  }
  return [...byId.values()];
}

/**
 * The unsigned catalogue of a channel. The revision is the time in seconds, so it only goes up
 * and the server refuses a run that started before the last published one.
 */
export function buildDocument({ channel, pauses, startedAt, root = ROOT }) {
  if (!CHANNELS.includes(channel)) throw new CatalogError("channel must be stable or nightly");
  const revocations = readJson(join(root, "revocations.json"));
  checkFields(revocations, "revocations.json", ["revokedKeys", "revokedDigests"]);
  const listed = readSources(root)
    .filter((source) => source.channels[channel])
    .map((source) => listSource(source, channel, pauses[channel]?.[source.id], root));
  return {
    formatVersion: 1,
    catalogId: "mangaverse",
    channel,
    revision: Math.floor(startedAt / 1000),
    issuedAt: new Date(startedAt).toISOString(),
    keyId: readJson(join(root, "catalog-keys.json"))[channel].keyId,
    publisherKeys: mergeKeys(listed.map(({ key }) => key)),
    revokedKeys: revocations.revokedKeys,
    revokedDigests: revocations.revokedDigests,
    sources: listed.map(({ entry }) => entry),
  };
}
