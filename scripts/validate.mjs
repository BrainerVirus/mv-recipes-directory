#!/usr/bin/env node
// Validates directory.json against every family's live registry index.
// Node stdlib only (Node 20+ for global fetch). Run: node scripts/validate.mjs

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIRECTORY_PATH = path.join(ROOT, "directory.json");
const TIMEOUT_MS = 30_000;
const USER_AGENT = "mv-recipes-directory-validate";
export const VALID_PLATFORMS = new Set(["desktop", "web"]);

const failures = [];
const passed = [];

function failure(message) {
  failures.push(message);
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0 && value === value.trim();
}

function httpsUrl(value) {
  if (typeof value !== "string" || value !== value.trim()) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (isPlainObject(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

async function fetchWithTimeout(url, options = {}) {
  return fetch(url, {
    redirect: "follow",
    headers: { "user-agent": USER_AGENT, ...(options.headers ?? {}) },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    ...options,
  });
}

async function fetchJson(url) {
  const response = await fetchWithTimeout(url, { headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`invalid JSON (${error.message})`);
  }
}

export function validateEntryShape(entry, index, reportFailure = failure) {
  const at = `entries[${index}]`;
  if (!isPlainObject(entry)) {
    reportFailure(`${at}: entry must be an object`);
    return null;
  }
  const label = `${at}${isNonEmptyString(entry.name) ? ` (${entry.name})` : ""}`;

  if (!isNonEmptyString(entry.name)) {
    reportFailure(
      `${label}: "name" must be a non-empty string without leading/trailing whitespace`,
    );
  }

  if ("kind" in entry && entry.kind !== "template") {
    reportFailure(`${label}: "kind" must be omitted or "template"`);
  }

  if (
    typeof entry.repo !== "string" ||
    !/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(entry.repo)
  ) {
    reportFailure(
      `${label}: "repo" must be an https://github.com/<owner>/<repo> URL without trailing slash or query`,
    );
  }

  const pagesUrl = httpsUrl(entry.pagesUrl);
  if (!pagesUrl || !entry.pagesUrl.endsWith("/") || pagesUrl.search || pagesUrl.hash) {
    reportFailure(`${label}: "pagesUrl" must be an https URL ending in "/" with no query or hash`);
  }

  if (!httpsUrl(entry.registryIndexUrl)) {
    reportFailure(`${label}: "registryIndexUrl" must be an https URL`);
  } else if (
    typeof entry.pagesUrl === "string" &&
    entry.registryIndexUrl !== `${entry.pagesUrl}index.json`
  ) {
    reportFailure(
      `${label}: "registryIndexUrl" must equal pagesUrl + "index.json" (${JSON.stringify(entry.pagesUrl + "index.json")})`,
    );
  }

  if (!isNonEmptyString(entry.publisher)) {
    reportFailure(
      `${label}: "publisher" must be a non-empty string (the publisherId from your registry)`,
    );
  }

  if (!isNonEmptyString(entry.fingerprint) || !entry.fingerprint.includes(" ")) {
    reportFailure(
      `${label}: "fingerprint" must be the grouped display fingerprint copied from the family page (e.g. "ZdBO h5Fm ...")`,
    );
  }

  if (!isNonEmptyString(entry.fingerprintFull)) {
    reportFailure(
      `${label}: "fingerprintFull" must be a non-empty string (the full "fingerprint" from index.json)`,
    );
  }

  if (typeof entry.official !== "boolean") {
    reportFailure(`${label}: "official" must be true or false`);
  }

  if (entry.kind === "template") {
    if ("platforms" in entry) {
      reportFailure(
        `${label}: template entries must omit "platforms" (the template is not an installable provider)`,
      );
    }
  } else if (
    !Array.isArray(entry.platforms) ||
    entry.platforms.length === 0 ||
    !entry.platforms.every(
      (platform) => typeof platform === "string" && VALID_PLATFORMS.has(platform),
    )
  ) {
    reportFailure(
      `${label}: "platforms" must be a non-empty array containing "desktop" (and optionally "web" for official families)`,
    );
  } else {
    const uniquePlatforms = new Set(entry.platforms);
    if (uniquePlatforms.size !== entry.platforms.length) {
      reportFailure(`${label}: "platforms" must not contain duplicate entries`);
    }
    if (!uniquePlatforms.has("desktop")) {
      reportFailure(`${label}: "platforms" must include "desktop"`);
    }
    if (entry.official === false && uniquePlatforms.has("web")) {
      reportFailure(
        `${label}: community families cannot include "web" in "platforms" (community families are Desktop only; use ["desktop"])`,
      );
    }
  }

  if (
    typeof entry.addedAt !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(entry.addedAt) ||
    Number.isNaN(Date.parse(`${entry.addedAt}T00:00:00Z`))
  ) {
    reportFailure(`${label}: "addedAt" must be a date string in YYYY-MM-DD form`);
  }

  if (!Array.isArray(entry.providers)) {
    reportFailure(`${label}: "providers" must be an array`);
  } else {
    if (entry.kind === "template" && entry.providers.length > 0) {
      reportFailure(
        `${label}: template entries must have "providers": [] (the template is not an installable provider)`,
      );
    }
    entry.providers.forEach((provider, providerIndex) => {
      const pat = `${label}.providers[${providerIndex}]`;
      if (!isPlainObject(provider)) {
        reportFailure(`${pat}: provider must be an object`);
        return;
      }
      if (!isNonEmptyString(provider.id) || /\s/.test(provider.id)) {
        reportFailure(`${pat}: "id" must be a non-empty providerId without whitespace`);
      }
      if (!isNonEmptyString(provider.name)) {
        reportFailure(`${pat}: "name" must be a non-empty string`);
      }
      if (!isNonEmptyString(provider.version)) {
        reportFailure(`${pat}: "version" must be a non-empty string`);
      }
      if (
        !Array.isArray(provider.languages) ||
        provider.languages.length === 0 ||
        !provider.languages.every((language) => isNonEmptyString(language))
      ) {
        reportFailure(`${pat}: "languages" must be a non-empty array of non-empty strings`);
      }
      if (!isPlainObject(provider.contentFlags)) {
        reportFailure(`${pat}: "contentFlags" must be an object of booleans`);
      } else {
        const flags = provider.contentFlags;
        for (const [flag, value] of Object.entries(flags)) {
          if (typeof value !== "boolean") {
            reportFailure(`${pat}: "contentFlags.${flag}" must be a boolean`);
          }
        }
        for (const required of ["nsfw", "suggestive", "violence"]) {
          if (typeof flags[required] !== "boolean") {
            reportFailure(`${pat}: "contentFlags" must include boolean "${required}"`);
          }
        }
      }
      if (!httpsUrl(provider.installUrl)) {
        reportFailure(
          `${pat}: "installUrl" must be a public https URL (the entry's installUrl from your registry index.json)`,
        );
      }
    });
  }

  return label;
}

function checkDuplicates(entries) {
  const seenRepos = new Map();
  const seenPages = new Map();
  const seenIndexes = new Map();
  const seenNames = new Map();
  const seenProviderIds = new Map();

  entries.forEach((entry, index) => {
    if (!isPlainObject(entry)) return;
    const label = `entries[${index}]${isNonEmptyString(entry.name) ? ` (${entry.name})` : ""}`;
    const check = (map, value, what) => {
      if (typeof value !== "string" || !value) return;
      const key = value.toLowerCase();
      if (map.has(key)) {
        failure(
          `${label}: duplicate ${what} ${JSON.stringify(value)} (already used by entries[${map.get(key)}])`,
        );
      } else {
        map.set(key, index);
      }
    };
    check(seenRepos, entry.repo, "repo URL");
    check(seenPages, entry.pagesUrl, "pagesUrl");
    check(seenIndexes, entry.registryIndexUrl, "registryIndexUrl");
    check(seenNames, entry.name, "family name");
    if (Array.isArray(entry.providers)) {
      for (const provider of entry.providers) {
        if (isPlainObject(provider)) {
          check(seenProviderIds, provider.id, "provider id");
        }
      }
    }
  });
}

async function verifyEntry(entry, index) {
  const failuresBefore = failures.length;
  const label = `entries[${index}]${isNonEmptyString(entry.name) ? ` (${entry.name})` : ""}`;

  if (!httpsUrl(entry.registryIndexUrl)) {
    failure(
      `${label}: skipped live registry check because registryIndexUrl is not a valid https URL`,
    );
    return;
  }

  let registry;
  try {
    registry = await fetchJson(entry.registryIndexUrl);
  } catch (error) {
    failure(`${label}: cannot load live registry ${entry.registryIndexUrl}: ${error.message}`);
    return;
  }

  if (!isPlainObject(registry)) {
    failure(`${label}: live registry at ${entry.registryIndexUrl} is not a JSON object`);
    return;
  }

  if (typeof registry.displayFingerprint !== "string") {
    failure(`${label}: live registry has no string "displayFingerprint"`);
  } else if (registry.displayFingerprint !== entry.fingerprint) {
    failure(
      `${label}: fingerprint mismatch — directory has ${JSON.stringify(entry.fingerprint)} but live registry displayFingerprint is ${JSON.stringify(registry.displayFingerprint)} (copy it exactly from the family page)`,
    );
  }

  if (typeof registry.fingerprint !== "string") {
    failure(`${label}: live registry has no string "fingerprint"`);
  } else if (registry.fingerprint !== entry.fingerprintFull) {
    failure(
      `${label}: fingerprintFull mismatch — directory has ${JSON.stringify(entry.fingerprintFull)} but live registry fingerprint is ${JSON.stringify(registry.fingerprint)}`,
    );
  }

  if (!Array.isArray(registry.publisherKeys) || registry.publisherKeys.length === 0) {
    failure(`${label}: live registry has no publisherKeys`);
  } else {
    const publisherIds = registry.publisherKeys
      .filter((key) => isPlainObject(key) && typeof key.publisherId === "string")
      .map((key) => key.publisherId);
    if (!publisherIds.includes(entry.publisher)) {
      failure(
        `${label}: "publisher" ${JSON.stringify(entry.publisher)} is not a publisherId in the live registry publisherKeys (${publisherIds.join(", ") || "none"})`,
      );
    }
  }

  if (!Array.isArray(registry.entries)) {
    failure(`${label}: live registry has no "entries" array`);
  } else if (entry.kind === "template") {
    // Template entries are tools, not installable providers: only the live
    // fingerprint and publisher are checked. The template's checked-in fixture
    // entry is synthetic and is intentionally not listed as a provider.
  } else if (Array.isArray(entry.providers)) {
    const liveProviders = new Map();
    registry.entries.forEach((raw, rawIndex) => {
      if (!isPlainObject(raw) || !isPlainObject(raw.descriptor)) {
        failure(`${label}: live registry entry #${rawIndex} is malformed (missing descriptor)`);
        return;
      }
      const descriptor = raw.descriptor;
      if (typeof descriptor.providerId !== "string" || !descriptor.providerId) {
        failure(`${label}: live registry entry #${rawIndex} has no descriptor.providerId`);
        return;
      }
      if (typeof descriptor.version !== "string" || !descriptor.version) {
        failure(
          `${label}: live registry entry #${rawIndex} (${descriptor.providerId}) has no descriptor.version`,
        );
        return;
      }
      if (typeof raw.name !== "string" || !raw.name) {
        failure(
          `${label}: live registry entry #${rawIndex} (${descriptor.providerId}) has no name`,
        );
        return;
      }
      if (
        !Array.isArray(descriptor.languages) ||
        !descriptor.languages.every((language) => typeof language === "string")
      ) {
        failure(
          `${label}: live registry entry #${rawIndex} (${descriptor.providerId}) has invalid descriptor.languages`,
        );
        return;
      }
      if (!isPlainObject(descriptor.contentFlags)) {
        failure(
          `${label}: live registry entry #${rawIndex} (${descriptor.providerId}) has invalid descriptor.contentFlags`,
        );
        return;
      }
      if (typeof raw.installUrl !== "string" || !httpsUrl(raw.installUrl)) {
        failure(
          `${label}: live registry entry #${rawIndex} (${descriptor.providerId}) has no https installUrl`,
        );
        return;
      }
      if (liveProviders.has(descriptor.providerId)) {
        failure(
          `${label}: live registry lists provider id ${JSON.stringify(descriptor.providerId)} more than once`,
        );
        return;
      }
      liveProviders.set(descriptor.providerId, {
        name: raw.name,
        version: descriptor.version,
        languages: [...descriptor.languages].sort(),
        contentFlags: descriptor.contentFlags,
        installUrl: raw.installUrl,
      });
    });

    const listedIds = new Set();
    for (const provider of entry.providers) {
      if (!isPlainObject(provider) || typeof provider.id !== "string") continue;
      const pat = `${label}.providers[${JSON.stringify(provider.id)}]`;
      if (listedIds.has(provider.id)) {
        failure(`${pat}: duplicates provider id within the entry`);
        continue;
      }
      listedIds.add(provider.id);
      const live = liveProviders.get(provider.id);
      if (!live) {
        failure(
          `${pat}: provider id is not in the live registry entries (live ids: ${[...liveProviders.keys()].join(", ") || "none"})`,
        );
        continue;
      }
      if (provider.version !== live.version) {
        failure(
          `${pat}: version mismatch — directory has ${JSON.stringify(provider.version)} but live registry has ${JSON.stringify(live.version)}`,
        );
      }
      if (provider.name !== live.name) {
        failure(
          `${pat}: name mismatch — directory has ${JSON.stringify(provider.name)} but live registry has ${JSON.stringify(live.name)}`,
        );
      }
      if (provider.installUrl !== live.installUrl) {
        failure(
          `${pat}: installUrl mismatch — directory has ${JSON.stringify(provider.installUrl)} but live registry has ${JSON.stringify(live.installUrl)}`,
        );
      }
      if (
        Array.isArray(provider.languages) &&
        provider.languages.every((language) => typeof language === "string") &&
        stableStringify([...provider.languages].sort()) !== stableStringify(live.languages)
      ) {
        failure(
          `${pat}: languages mismatch — directory has ${JSON.stringify(provider.languages)} but live registry has ${JSON.stringify(live.languages)}`,
        );
      }
      if (
        isPlainObject(provider.contentFlags) &&
        stableStringify(provider.contentFlags) !== stableStringify(live.contentFlags)
      ) {
        failure(
          `${pat}: contentFlags mismatch — directory has ${JSON.stringify(provider.contentFlags)} but live registry has ${JSON.stringify(live.contentFlags)}`,
        );
      }
    }

    for (const liveId of liveProviders.keys()) {
      if (!listedIds.has(liveId)) {
        failure(
          `${label}: live registry provider ${JSON.stringify(liveId)} is missing from directory.json providers`,
        );
      }
    }
  }

  if (
    typeof entry.repo === "string" &&
    /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(entry.repo)
  ) {
    try {
      const response = await fetchWithTimeout(entry.repo, {
        headers: { accept: "text/html" },
      });
      await response.body?.cancel().catch(() => {});
      if (response.status !== 200) {
        failure(`${label}: repo URL ${entry.repo} returned HTTP ${response.status} (expected 200)`);
      }
    } catch (error) {
      failure(`${label}: repo URL ${entry.repo} could not be fetched: ${error.message}`);
    }
  }

  if (failures.length === failuresBefore) {
    const providerSummary =
      Array.isArray(entry.providers) && entry.providers.length > 0
        ? entry.providers
            .filter((provider) => isPlainObject(provider))
            .map((provider) => `${provider.id}@${provider.version}`)
            .join(", ")
        : entry.kind === "template"
          ? "template (not a provider)"
          : "no providers";
    const platformSummary =
      entry.kind === "template"
        ? ""
        : ` [${Array.isArray(entry.platforms) && entry.platforms.includes("web") ? "Web + Desktop" : "Desktop only"}]`;
    passed.push(
      `${label}: ${providerSummary}${platformSummary} — fingerprint ${entry.fingerprint}`,
    );
  }
}

async function main() {
  let raw;
  try {
    raw = await readFile(DIRECTORY_PATH, "utf8");
  } catch (error) {
    console.error(`Cannot read directory.json: ${error.message}`);
    process.exit(1);
  }

  let directory;
  try {
    directory = JSON.parse(raw);
  } catch (error) {
    console.error(`directory.json is not valid JSON: ${error.message}`);
    process.exit(1);
  }

  if (!Array.isArray(directory)) {
    console.error("directory.json must contain a JSON array of family entries.");
    process.exit(1);
  }
  if (directory.length === 0) {
    console.error("directory.json must contain at least one family entry.");
    process.exit(1);
  }

  directory.forEach((entry, index) => validateEntryShape(entry, index));
  checkDuplicates(directory);

  for (let index = 0; index < directory.length; index += 1) {
    const entry = directory[index];
    if (!isPlainObject(entry)) continue;
    await verifyEntry(entry, index);
  }

  if (failures.length > 0) {
    console.error(`\n✗ Validation failed with ${failures.length} problem(s):`);
    for (const message of failures) console.error(`  - ${message}`);
    process.exit(1);
  }

  console.log(
    `✓ directory.json is valid: ${directory.length} entries checked against live registries and repos.`,
  );
  for (const line of passed.sort()) console.log(`  ✓ ${line}`);
}

const isEntrypoint =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  await main();
}
