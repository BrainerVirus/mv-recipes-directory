# MangaVerse provider directory

Public directory of MangaVerse provider families — signed recipe registries, hosted on GitHub Pages, that add manga, comic and webtoon sources to the MangaVerse web and desktop apps.

- **Directory page:** https://brainervirus.github.io/mv-recipes-directory/ (GitHub Pages, built from `directory.json` on every push to `main`)
- **Machine-readable listing:** [`directory.json`](./directory.json)

The directory ships no provider code and installs nothing itself. It lists official families (maintained by the MangaVerse owner) and community families (published by anyone, approved by the owner through a pull request). For each family it shows platform support (**Web + Desktop** or **Desktop only**), links the family's Pages page, source repository and registry JSON, and exposes per-provider **Add to desktop app** deep links — plus **Add to web app** for Web + Desktop official families.

## Install a provider

1. Open the directory page (or a family's Pages page linked from it).
2. Compare the **publisher fingerprint** shown on the page with the publisher through a separate, trusted channel (the family's repository, release notes, chat, or the publisher directly). Do not trust a fingerprint that only appears on the same page that serves the registry.
3. Click **Add to web app** (shown only for **Web + Desktop** families) or **Add to desktop app**.
   - Web (Web + Desktop official families only): `https://mangaverse-web.vercel.app/providers/add?recipe=<encoded signed-bundle URL>&fp=<display fingerprint>`
   - Desktop (all families): `mangaverse://install-extension?url=<encoded signed-bundle URL>&fp=<display fingerprint>`
4. Review the app's install screen — domains, permissions, languages and content flags — and confirm.

### Trust model

At add time the app pins the publisher key derived from the fingerprint. The fingerprint is the publisher identity for this family: the registry's signed descriptors are verified against the publisher key that the fingerprint commits to. A same-page fingerprint alone does not prove publisher identity, so always confirm it out-of-band.

The directory is a curated link index, not a signature authority. Approval by merge is moderation, not endorsement of provider code. CI enforces that the fingerprint recorded in `directory.json` matches the **live** registry's `displayFingerprint` and `fingerprint` (so a pull request cannot list a family with a wrong or spoofed fingerprint), that the publisher id exists in the live registry, that the listed provider ids, versions, names, languages, content flags and install URLs match the live registry entries, and that the repository URL responds with HTTP 200.

### Platform support (Web vs Desktop)

- **Desktop app (Electron):** Runs every official and community family directly from the user's own IP with full header/Referer support and no account required (signing in only adds optional sync).
- **Web app (invite-only PWA):** Routes **only reviewed, owner-signed official families that pass Cloudflare Worker egress** (`manhwaus`, `asurascans`, `apollcomics`, `mangagoku`) plus MangaDex through the shared Cloudflare gateway. Datacenter-blocked sources (such as `remanga`, blocked by DDoS-Guard from both Cloudflare Workers and Vercel) and all **community families** never use the gateway and stay **Desktop only**.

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

## Submit a community provider

Anyone can add their own provider family. The owner approves an entry by merging the pull request; merging to `main` rebuilds and deploys the directory page.

1. **Publish your family registry.** Use the [family recipe repo template](https://github.com/BrainerVirus/mangaverse-recipes-template) to host signed recipes on GitHub Pages, with a live `index.json` at `https://<owner>.github.io/<repo>/index.json` and the matching add-page at `https://<owner>.github.io/<repo>/`.
2. **Fork this repository** and create a branch.
3. **Add one entry to `directory.json`** with `"official": false` and `"platforms": ["desktop"]`, pointing at your repo, Pages URL and registry index URL. Copy `fingerprint` (the grouped display fingerprint) and `fingerprintFull` (the full `fingerprint`) **exactly** from your live `index.json` / family page. Set `publisher` to the `publisherId` from your registry's `publisherKeys`, and list each provider with its `id`, `name`, `version`, `languages`, `contentFlags` and `installUrl` exactly as published in your live registry.
4. **Validate locally:** `node --test scripts/validate.test.mjs && node scripts/validate.mjs` (Node 20+, no dependencies). It runs schema tests and fetches every entry's live registry and repository.
5. **Open a pull request** and fill in the PR template.
6. **CI validates automatically.** A red check means a bad or stale entry — for example a fingerprint, publisher, provider version or repo link that does not match the live registry. Fix the entry and push again.
7. **The owner reviews and merges** to approve. The merge to `main` runs validation again and deploys the updated Pages site with your family in the **Community** section.

Rules:

- One family per pull request; do not edit official entries or another family's entry.
- The fingerprint must match the live registry exactly; it cannot be typed independently of the publisher key.
- Content flags must be honest and match the live registry.
- You must be the publisher or have the publisher's permission to list the family.
- Keep the entry in sync with your registry: if you publish a new provider version, language or content flag, update `directory.json` in a follow-up pull request. CI fails on drift.

Full schema, example entry and validation details are in [`CONTRIBUTING.md`](./CONTRIBUTING.md).

## Repository layout

- `directory.json` — source of truth: one array entry per family.
- `index.html` — static directory page; builds the Official / Community / Tools sections from `directory.json` in the browser.
- `scripts/validate.mjs` — Node-stdlib-only validator run by CI on every pull request and on `main`.
- `scripts/validate.test.mjs` — `node:test` unit tests for `directory.json` schema and platform rules.
- `.github/workflows/ci.yml` — pull requests run validation; pushes to `main` validate, build the Pages artifact from `directory.json` and deploy it with `actions/deploy-pages`.
- `CONTRIBUTING.md` — submission guide and entry schema.
- `.github/PULL_REQUEST_TEMPLATE.md` — submitter checklist.
