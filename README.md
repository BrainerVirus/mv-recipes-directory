# MangaVerse provider directory

Public directory of MangaVerse provider families — signed recipe registries, hosted on GitHub Pages, that add manga, comic and webtoon sources to the MangaVerse web and desktop apps.

- **Directory page:** https://brainervirus.github.io/mv-recipes-directory/ (GitHub Pages, built from `directory.json` on every push to `main`)
- **Machine-readable listing:** [`directory.json`](./directory.json)

The directory ships no provider code and installs nothing itself. It lists the official families maintained by the MangaVerse owner. **Community submissions are closed.** For each family it shows platform support (**Web + Desktop** or **Desktop only**), links the family's Pages page, source repository and registry JSON, and exposes per-provider **Add to desktop app** deep links — plus **Add to web app** for Web + Desktop official families.

## Install a provider

1. Open the directory page (or a family's Pages page linked from it).
2. Compare the **publisher fingerprint** shown on the page with the publisher through a separate, trusted channel (the family's repository, release notes, chat, or the publisher directly). Do not trust a fingerprint that only appears on the same page that serves the registry.
3. Click **Add to web app** (shown only for **Web + Desktop** families) or **Add to desktop app**.
   - Web (Web + Desktop official families only): `https://mangaverse-web.vercel.app/providers/add?recipe=<encoded signed-bundle URL>&fp=<display fingerprint>`
   - Desktop (all families): `mangaverse://install-extension?url=<encoded signed-bundle URL>&fp=<display fingerprint>`
4. Review the app's install screen — domains, permissions, languages and content flags — and confirm.

### Trust model

At add time the app pins the publisher key derived from the fingerprint. The fingerprint is the publisher identity for this family: the registry's signed descriptors are verified against the publisher key that the fingerprint commits to. A same-page fingerprint alone does not prove publisher identity, so always confirm it out-of-band.

The directory page is a curated link index and signs nothing; the app's signed list is the [source catalogue](#source-catalogue). CI enforces that the fingerprint recorded in `directory.json` matches the **live** registry's `displayFingerprint` and `fingerprint` (so a pull request cannot list a family with a wrong or spoofed fingerprint), that the publisher id exists in the live registry, that the listed provider ids, versions, names, languages, content flags and install URLs match the live registry entries, and that the repository URL responds with HTTP 200.

### Platform support (Web vs Desktop)

- **Desktop app (Electron):** Runs every family directly from the user's own IP with full header/Referer support and no account required (signing in only adds optional sync).
- **Web app (invite-only PWA):** Routes **only reviewed, owner-signed official families that pass Cloudflare Worker egress** (`manhwaus`, `asurascans`, `apollcomics`, `mangagoku`) plus MangaDex through the shared Cloudflare gateway. Datacenter-blocked sources (such as `remanga`, blocked by DDoS-Guard from both Cloudflare Workers and Vercel) never use the gateway and stay **Desktop only**.

## Official families

| Family | Publisher | Provider(s) | Platform | Fingerprint | Links |
| --- | --- | --- | --- | --- | --- |
| MangaVerse YiiMadara recipes | `yiimadara-publisher` | `manhwaus` (en) | Web + Desktop | `ZdBO h5Fm DN5- kEBe rvir 2Q` | [Pages](https://brainervirus.github.io/mv-recipes-yiimadara/) · [Repo](https://github.com/BrainerVirus/mv-recipes-yiimadara) · [Registry](https://brainervirus.github.io/mv-recipes-yiimadara/index.json) |
| MangaVerse Asura-family recipes | `brainervirus` | `asurascans` (en) | Web + Desktop | `vhzO V3tC NqpT 6kx9 teYA _A` | [Pages](https://brainervirus.github.io/mv-recipes-asura/) · [Repo](https://github.com/BrainerVirus/mv-recipes-asura) · [Registry](https://brainervirus.github.io/mv-recipes-asura/index.json) |
| MangaVerse Madara-family recipes | `madara-family-publisher` | `apollcomics` (es) | Web + Desktop | `IcFY _PwY pYID Olg8 Zs5G hQ` | [Pages](https://brainervirus.github.io/mv-recipes-madara/) · [Repo](https://github.com/BrainerVirus/mv-recipes-madara) · [Registry](https://brainervirus.github.io/mv-recipes-madara/index.json) |
| MangaVerse MangaBox-family recipes | `brainervirus` | `mangagoku` (en) | Web + Desktop | `YHER sKHD LDx3 4Fqq Goz2 yg` | [Pages](https://brainervirus.github.io/mv-recipes-mangabox/) · [Repo](https://github.com/BrainerVirus/mv-recipes-mangabox) · [Registry](https://brainervirus.github.io/mv-recipes-mangabox/index.json) |
| MangaVerse Remanga-family recipes | `brainervirus` | `remanga` (ru) | Desktop only | `Brkh JWSC yy5Q __2Y PZil uQ` | [Pages](https://brainervirus.github.io/mv-recipes-remanga/) · [Repo](https://github.com/BrainerVirus/mv-recipes-remanga) · [Registry](https://brainervirus.github.io/mv-recipes-remanga/index.json) |

## Tools and templates

| Repository | What it is | Fingerprint | Links |
| --- | --- | --- | --- |
| MangaVerse family recipe repo template | Starting point for publishing a family registry: static Pages, signing workflow, add-to-MangaVerse page. Not an installable provider. | `DPHZ _NmI M9c9 RKZ3 KqTQ AA` | [Pages](https://brainervirus.github.io/mangaverse-recipes-template/) · [Repo](https://github.com/BrainerVirus/mangaverse-recipes-template) · [Registry](https://brainervirus.github.io/mangaverse-recipes-template/index.json) |

## Source catalogue

The MangaVerse app shows its sources from one signed catalogue per channel, `stable` and `nightly`. This repository builds, signs and publishes both. The format is described in [`docs/source-catalog.md`](https://github.com/BrainerVirus/mangaverse/blob/main/docs/source-catalog.md) of the app.

Each `sources/<id>.json` holds the texts, the colours and, per channel, what is published:

| Field | Meaning |
| --- | --- |
| `channels.<channel>.status` | `available` or `draft`. A draft can only be in `nightly`; leave a channel out to hide the source there. |
| `channels.<channel>.release` | The version offered. It must be saved in `releases/<id>/`. |
| `channels.<channel>.webReleases` | Versions approved for the web app, the older ones still in use included. Empty means desktop only. |
| `gateway.<version>` | The gateway policy of that version: its `revision`, `version` and `digest`. |

### Add a source or a new version

1. Publish it in its family repository.
2. For a new source, write `sources/<id>.json` and add it to the options in `pause.yml` and to `directory.json`.
3. Run `node scripts/accept-release.mjs <id>`. It checks the live bundle and saves the signed descriptor in `releases/`.
4. Set the version under `channels.nightly`, open a pull request and merge it.
5. Run **Publish catalogue** for `nightly` and try it in the nightly app.
6. Do the same with `channels.stable`.

A web release must be in the gateway policy of that channel first. Publishing stops if it is not.

### Publish

Run [**Publish catalogue**](../../actions/workflows/publish.yml) and choose the channel. It only checks unless you untick the dry run. `stable` then waits for the owner's approval; the summary of the run shows what will be published.

A run is refused when `main` moved after it started, or when a newer catalogue was published while it waited. Start a new run; do not use **Re-run all jobs**, which keeps the old commit.

### Pause a source

Run [**Pause a source**](../../actions/workflows/pause.yml). It works from a phone. The app stops new requests to that source and shows the reason; saved chapters stay readable. `resume` undoes it.

- It publishes everything `main` lists for that channel, so `main` must only hold what is ready for it.
- A pause is saved in the `catalog-state` branch before the approval. If you reject the approval, the next publish still includes the pause; run `resume` to drop it.
- It does not contact the family sites or the gateway, so it works while they are down. The gateway's own `disabled-providers` switch works without any publish.

### Revoke

Add key ids or recipe digests to `revocations.json`, at most 128 of each. Never remove an entry: that lifts the revocation. A source whose listed release is revoked must be moved to another release or taken out in the same pull request, or the build stops.

### Settings

| Where | Name | Value |
| --- | --- | --- |
| Environments `production` (stable) and `nightly` | `CATALOG_SIGNING_KEY` | The active key of that channel, stored by `pnpm catalog:setup-keys` in the app repository |
| | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | The project that serves that channel. **Leave both unset in `nightly`** until nightly has its own project. |
| Repository variables | `GATEWAY_URL_STABLE`, `GATEWAY_URL_NIGHTLY` | The gateway of that channel |
| | `STABLE_SUPABASE_URL` | The address of the stable project. It is not a secret. |

- Both environments accept only `main`, and `production` needs the owner's approval.
- `main` must be protected: require a pull request, no force pushes, no deletion. Otherwise anyone who can push could sign for nightly, which has no approval.
- Nightly shares the stable Supabase project today, and `nightly` has no approval. With that project's service key there, any run on `main` could change stable data without the owner. The upload also refuses a nightly address equal to `STABLE_SUPABASE_URL`, but that does not protect a stored key.
- `catalog-state` holds the pauses. Create it once, before the first publish, from a clone of this repository: `node scripts/pause-state.mjs init`. Then block its deletion and force pushes with a ruleset, but do not require pull requests: the pause workflow pushes to it. While it is missing, publishing and pausing stop. If it is ever deleted, restore its last commit; `init` would lift every pause.
- Never store any of these secrets for the whole repository.
- Signing keys are never in this repository. `catalog-keys.json` has the public halves, so a run stops when the stored key is another one.

## Repository layout

- `directory.json` — one array entry per family, for the directory page. Tests keep it in step with `sources/`.
- `sources/`, `releases/`, `revocations.json`, `catalog-keys.json` — what the source catalogue is built from.
- `scripts/build-catalog.mjs`, `scripts/check-with-app.mjs` — build the unsigned catalogue and run it through the app's own verifier. No secrets.
- `scripts/publish-catalog.mjs` — signs and uploads it.
- `scripts/check-current-main.mjs` — stops a publish or pause that is not on the current `main`.
- `scripts/pause-state.mjs`, `scripts/accept-release.mjs` — paused sources and accepted releases.
- `index.html` — static directory page; builds its sections from `directory.json` in the browser.
- `scripts/validate.mjs` — Node-stdlib-only validator run by CI on every pull request and on `main`.
- `scripts/*.test.mjs` — `node:test` tests. Run them with `node --test 'scripts/*.test.mjs'`; there is nothing to install.
- `.github/workflows/ci.yml` — tests, validates `directory.json` and checks both catalogues on every pull request; pushes to `main` also deploy the directory page.
- `.github/workflows/publish.yml`, `.github/workflows/pause.yml` — run by hand.
