# Contributing to the MangaVerse provider directory

This guide explains how to list a community provider family in `directory.json`. Official entries are maintained by the MangaVerse owner; do not edit them in a community pull request.

## Before you open a pull request

You need:

- A **public GitHub repository** for your provider family, with a signed registry published on GitHub Pages.
- A live `index.json` at `<pagesUrl>index.json` containing `publisherKeys`, `fingerprint`, `displayFingerprint` and `entries`, with every entry's `installUrl` serving a signed bundle.
- The family's **Pages page** implementing **Add to desktop app** (and **Add to web app** if using the [family recipe repo template](https://github.com/BrainerVirus/mangaverse-recipes-template), which generates the add page out of the box). Note that community families are listed as **Desktop only** (`"platforms": ["desktop"]`) in this directory.
- Your provider tested in the MangaVerse app.
- Permission to list the family: you must be the publisher or have the publisher's permission.

## Process

1. **Fork** `BrainerVirus/mv-recipes-directory` and create a branch from `main`.
2. **Add one entry** to the top-level `directory.json` array with `"official": false` and `"platforms": ["desktop"]`. Do not change any existing entry.
3. **Copy the identity fields from your live registry.** Open your deployed `index.json` (or your family page) and copy:
   - `displayFingerprint` → `fingerprint` (grouped, with spaces, exact characters)
   - `fingerprint` → `fingerprintFull` (exact)
   - a `publisherId` from `publisherKeys` → `publisher`
   - each registry `entry.name` → provider `name`; `entry.descriptor.providerId` → `id`; `entry.descriptor.version` → `version`; `entry.descriptor.languages` → `languages`; `entry.descriptor.contentFlags` → `contentFlags`; `entry.installUrl` → `installUrl`.
   Do not type the fingerprint by hand. If you mistype a single character, CI rejects the entry because it will not equal your live registry.
4. **Run the validator locally:**

   ```sh
   node --test scripts/validate.test.mjs
   node scripts/validate.mjs
   ```

   Node 20 or newer is required (it uses the built-in `fetch` and `node:test`); there are no dependencies to install. The commands exit `0` and `validate.mjs` prints one line per valid entry, or exits `1` with a reason for every problem.

5. **Commit and open a pull request** against `main`. Fill in the pull request template checklist.
6. **Wait for CI.** The `Validate directory` check fetches every listed family's live registry and repository. A red check means the entry does not match reality — fix `directory.json` and push again.
7. **Owner review and merge.** The owner approves a family by merging its pull request. Merging to `main` validates again, builds the Pages artifact from `directory.json`, and deploys the directory page. Your family appears under **Community**.

Keep your entry in sync afterwards: when you publish a new provider version, add or remove a provider, change languages/content flags, or move your registry URL, open a follow-up pull request updating `directory.json`. CI fails while the entry and the live registry disagree.

## Entry schema

`directory.json` is a JSON array of family entries:

| Field | Type | Required | Rules |
| --- | --- | --- | --- |
| `name` | string | yes | Family display name; unique across the directory. |
| `kind` | string | no | Omit for provider families. Only the owner-managed template entry uses `"template"`. |
| `repo` | string | yes | `https://github.com/<owner>/<repo>` with no trailing slash, query or hash. Must return HTTP 200. |
| `pagesUrl` | string | yes | Public HTTPS family page URL ending in `/` (no query or hash). |
| `registryIndexUrl` | string | yes | Must equal `pagesUrl + "index.json"`, exact. |
| `publisher` | string | yes | A `publisherId` from the live registry's `publisherKeys`. |
| `fingerprint` | string | yes | The live registry's `displayFingerprint`, grouped with spaces, copied exactly. |
| `fingerprintFull` | string | yes | The live registry's full `fingerprint`, copied exactly. |
| `platforms` | string[] | yes (except template) | Supported platforms: `["desktop"]` or `["desktop", "web"]`. Must include `"desktop"`; community entries (`official: false`) must be `["desktop"]`; template entries (`kind: "template"`) must omit `platforms`. |
| `providers` | array | yes | Provider objects (see below). For `kind: "template"` must be `[]`. |
| `official` | boolean | yes | Must be `false` for community entries. |
| `addedAt` | string | yes | Date in `YYYY-MM-DD` form. |

Each provider object:

| Field | Type | Required | Rules |
| --- | --- | --- | --- |
| `id` | string | yes | The live entry's `descriptor.providerId`; unique across the whole directory. |
| `name` | string | yes | The live entry's `name`, exact. |
| `version` | string | yes | The live entry's `descriptor.version`, exact. |
| `languages` | string[] | yes | The live entry's `descriptor.languages`, non-empty. |
| `contentFlags` | object | yes | Boolean `nsfw`, `suggestive` and `violence` flags matching the live `descriptor.contentFlags`. |
| `installUrl` | string | yes | The live entry's HTTPS `installUrl` (signed bundle URL), exact. |

Template entries are the only exception for providers and platforms: they represent a repository tool, not an installable provider, so they have `"providers": []`, omit `platforms`, and CI checks only that the live registry parses and its fingerprint and publisher match.

## Example community entry

```json
{
  "name": "Example Scans recipes",
  "repo": "https://github.com/example/example-scans-recipes",
  "pagesUrl": "https://example.github.io/example-scans-recipes/",
  "registryIndexUrl": "https://example.github.io/example-scans-recipes/index.json",
  "publisher": "example-publisher",
  "fingerprint": "AbCd EfGh IjKl MnOp QrSt Uv",
  "fingerprintFull": "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789ABCD",
  "platforms": ["desktop"],
  "providers": [
    {
      "id": "examplescans",
      "name": "Example Scans",
      "version": "1.0.0",
      "languages": ["en"],
      "contentFlags": {
        "nsfw": false,
        "suggestive": false,
        "violence": true
      },
      "installUrl": "https://example.github.io/example-scans-recipes/signed/examplescans.json"
    }
  ],
  "official": false,
  "addedAt": "2026-12-20"
}
```

Replace every value with the exact values from your own live `index.json`. The example fingerprint above is illustrative; the real one must equal your registry's `displayFingerprint` character for character.

## What CI checks

`scripts/validate.mjs`:

1. **Shape** of `directory.json`: required fields, types, HTTPS URLs, exact `registryIndexUrl = pagesUrl + "index.json"`, valid `platforms` (`["desktop"]` for community families, omitted for template entries), three boolean content flags, valid date, and no duplicate family name, repo, pages URL, index URL or provider id across the directory.
2. **Live registry** for every entry:
   - the URL loads and parses as JSON;
   - `displayFingerprint` equals `entry.fingerprint` (anti-spoof: a pull request cannot publish a wrong fingerprint for a live registry);
   - `fingerprint` equals `entry.fingerprintFull`;
   - `entry.publisher` is one of the live registry's `publisherKeys[].publisherId`;
   - for provider families, the listed provider ids and versions match the live registry entries exactly, with no missing or extra providers, and names, languages, content flags and install URLs also match live (stale or dishonest rows fail).
3. **Repository link**: `https://github.com/<owner>/<repo>` responds with HTTP 200.

Any failure produces a nonzero exit and a message naming the entry and the exact mismatch.

## Trust and security

- The display fingerprint and full fingerprint are the publisher identity the app pins when a user adds a provider. Copy them exactly from your own family page / `index.json`.
- The directory does not execute provider code and does not sign anything. Merging an entry approves a listing, not provider content.
- **Community families are Desktop-only on web.** The MangaVerse web app's shared Cloudflare gateway only proxies MangaDex and reviewed, owner-signed official families that pass Cloudflare Worker egress; third-party community recipes never route through the gateway and run directly in the Electron desktop app from the user's own IP (no account required).
- Submissions must not include cookies, credentials, or code or instructions that bypass access controls. Declare content flags honestly.
- The owner may remove or reject an entry at any time — for example if the live registry disappears, stops matching the listing, or violates MangaVerse source policy.
- A same-page fingerprint is not proof of identity; tell users to compare the fingerprint out-of-band with your published repository or channel.
