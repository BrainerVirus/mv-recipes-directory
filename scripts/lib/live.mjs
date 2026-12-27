// Reads what the families and the gateway serve right now. Only public data, never a credential.
import { canonicalText, CatalogError, descriptorKey, isObject, sha256 } from "./catalog.mjs";

const MAX_BYTES = 1024 * 1024;

export async function fetchJson(url, fetchImpl = fetch) {
  if (new URL(url).protocol !== "https:") throw new CatalogError(`${url} is not https`);
  let response;
  let text;
  try {
    response = await fetchImpl(url, { signal: AbortSignal.timeout(20_000), redirect: "error" });
    text = await response.text();
  } catch (error) {
    throw new CatalogError(`no answer from ${url}: ${error.message}`);
  }
  if (!response.ok) throw new CatalogError(`${url} answered HTTP ${response.status}`);
  if (text.length > MAX_BYTES) throw new CatalogError(`${url} is too large`);
  try {
    return JSON.parse(text);
  } catch {
    throw new CatalogError(`${url} is not JSON`);
  }
}

const sameSet = (left, right) =>
  canonicalText([...(left ?? [])].sort()) === canonicalText([...(right ?? [])].sort());

/** The live bundle of a source, after checking its signature and its recipe. */
export async function fetchBundle(source, fetchImpl, bundleUrl = source.bundleUrl) {
  const bundle = await fetchJson(bundleUrl, fetchImpl);
  const { descriptor, publisherKeys, recipe } = isObject(bundle) ? bundle : {};
  const key = descriptorKey({ descriptor, publisherKeys });
  const agrees =
    isObject(recipe) &&
    descriptor.providerId === source.id &&
    recipe.id === source.id &&
    recipe.version === descriptor.version &&
    sha256(canonicalText(recipe)) === descriptor.digest &&
    sameSet(recipe.domains, descriptor.declaredDomains) &&
    sameSet(recipe.languages, descriptor.languages) &&
    sameSet(recipe.capabilities, descriptor.operations) &&
    canonicalText(recipe.contentFlags) === canonicalText(descriptor.contentFlags);
  if (!agrees) throw new CatalogError(`${source.id}: the live recipe does not match its descriptor`);
  return { descriptor, publisherKeys: [key] };
}

/**
 * Compares the accepted release with the live one. A newer live release is only a warning: the
 * other channel may be trying it out, and it must not stop this one from publishing.
 */
export async function checkLive(source, release, fetchImpl, bundleUrl = source.bundleUrl) {
  const live = await fetchBundle(source, fetchImpl, bundleUrl);
  if (canonicalText(live) === canonicalText(release)) return null;
  const { version, revision } = live.descriptor;
  if (revision > release.descriptor.revision) {
    return `${source.id}: ${version} is live but ${release.descriptor.version} is listed, so nobody can install it on this channel`;
  }
  throw new CatalogError(`${source.id}: the live release differs from releases/${source.id}`);
}

/** Refuses a web release that the gateway of this channel does not serve. */
export async function checkGateway(source, version, gatewayUrl, fetchImpl) {
  const plan = source.gateway[version];
  const url = new URL(`/registry/${encodeURIComponent(source.id)}/${plan.revision}`, gatewayUrl);
  const { entry } = await fetchJson(url.href, fetchImpl);
  const matches =
    entry?.providerId === source.id &&
    entry.version === plan.version &&
    entry.digest === plan.digest &&
    entry.enabled === true;
  if (!matches) throw new CatalogError(`${source.id} ${version}: the gateway serves another policy`);
}
