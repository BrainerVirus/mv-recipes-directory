import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { validateEntryShape } from "./validate.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function makeOfficialEntry(overrides = {}) {
  return {
    name: "Example Official Family",
    repo: "https://github.com/BrainerVirus/mv-recipes-example",
    pagesUrl: "https://brainervirus.github.io/mv-recipes-example/",
    registryIndexUrl: "https://brainervirus.github.io/mv-recipes-example/index.json",
    publisher: "brainervirus",
    fingerprint: "AbCd EfGh IjKl MnOp QrSt Uv",
    fingerprintFull: "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789ABCD",
    platforms: ["desktop", "web"],
    providers: [
      {
        id: "example",
        name: "Example",
        version: "1.0.0",
        languages: ["en"],
        contentFlags: { nsfw: false, suggestive: false, violence: false },
        installUrl: "https://brainervirus.github.io/mv-recipes-example/signed/example.json",
      },
    ],
    official: true,
    addedAt: "2026-12-20",
    ...overrides,
  };
}

function collectErrors(entry) {
  const errors = [];
  validateEntryShape(entry, 0, (msg) => errors.push(msg));
  return errors;
}

test("accepts official Web + Desktop family", () => {
  assert.deepEqual(collectErrors(makeOfficialEntry({ platforms: ["desktop", "web"] })), []);
});

test("accepts official Desktop-only family", () => {
  assert.deepEqual(collectErrors(makeOfficialEntry({ platforms: ["desktop"] })), []);
});

test("accepts community Desktop-only family", () => {
  assert.deepEqual(
    collectErrors(makeOfficialEntry({ official: false, platforms: ["desktop"] })),
    [],
  );
});

test("rejects community family claiming web support", () => {
  const errors = collectErrors(
    makeOfficialEntry({ official: false, platforms: ["desktop", "web"] }),
  );
  assert.equal(errors.length, 1);
  assert.match(errors[0], /community families cannot include "web"/);
});

test("rejects provider family missing platforms", () => {
  const entry = makeOfficialEntry();
  delete entry.platforms;
  const errors = collectErrors(entry);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /"platforms"/);
});

test("rejects provider family without desktop platform", () => {
  const errors = collectErrors(makeOfficialEntry({ platforms: ["web"] }));
  assert.equal(errors.length, 1);
  assert.match(errors[0], /must include "desktop"/);
});

test("rejects unknown or duplicate platform entries", () => {
  const unknownErrors = collectErrors(makeOfficialEntry({ platforms: ["desktop", "mobile"] }));
  assert.equal(unknownErrors.length, 1);
  assert.match(unknownErrors[0], /"platforms"/);

  const dupErrors = collectErrors(makeOfficialEntry({ platforms: ["desktop", "desktop"] }));
  assert.equal(dupErrors.length, 1);
  assert.match(dupErrors[0], /duplicate/);
});

test("requires template entries to omit platforms", () => {
  const templateOk = makeOfficialEntry({ kind: "template", providers: [] });
  delete templateOk.platforms;
  assert.deepEqual(collectErrors(templateOk), []);

  const templateBad = makeOfficialEntry({
    kind: "template",
    providers: [],
    platforms: ["desktop"],
  });
  const errors = collectErrors(templateBad);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /template entries must omit "platforms"/);
});

test("directory.json entries pass shape validation and list Remanga as Desktop only", async () => {
  const raw = await readFile(path.join(ROOT, "directory.json"), "utf8");
  const directory = JSON.parse(raw);
  const errors = [];
  directory.forEach((entry, index) => validateEntryShape(entry, index, (msg) => errors.push(msg)));
  assert.deepEqual(errors, []);

  const desktop = directory.find((entry) => entry.repo.endsWith("/mv-recipes-desktop"));
  assert.ok(desktop, "expected mv-recipes-desktop entry in directory.json");
  assert.equal(desktop.official, true);
  assert.deepEqual(desktop.platforms, ["desktop"]);
  assert.equal(desktop.providers[0]?.id, "remanga");
});

function createFakeDom() {
  class FakeNode {
    constructor(tagName) {
      this.tagName = tagName;
      this.className = "";
      this.children = [];
      this.attributes = new Map();
      this.href = "";
      this._text = "";
    }
    set textContent(value) {
      this._text = String(value);
      this.children = [];
    }
    get textContent() {
      if (this.children.length === 0) return this._text;
      return this.children
        .map((child) => (typeof child === "string" ? child : child.textContent))
        .join("");
    }
    append(...nodes) {
      this.children.push(...nodes);
    }
    replaceChildren(...nodes) {
      this._text = "";
      this.children = [...nodes];
    }
    setAttribute(name, value) {
      this.attributes.set(name, String(value));
    }
    findAll(predicate, results = []) {
      if (predicate(this)) results.push(this);
      for (const child of this.children) {
        if (child instanceof FakeNode) child.findAll(predicate, results);
      }
      return results;
    }
  }

  const root = new FakeNode("div");
  const document = {
    querySelector(selector) {
      return selector === "#directory" ? root : null;
    },
    createElement(tag) {
      return new FakeNode(tag);
    },
    createTextNode(text) {
      return String(text);
    },
  };
  return { document, root };
}

test("index.html renders Web + Desktop vs Desktop only badges and omits web link for Remanga", async () => {
  const [html, directoryRaw] = await Promise.all([
    readFile(path.join(ROOT, "index.html"), "utf8"),
    readFile(path.join(ROOT, "directory.json"), "utf8"),
  ]);
  const scriptMatch = html.match(/<script type="module">([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, "expected inline module script in index.html");

  const { document, root } = createFakeDom();
  const directory = JSON.parse(directoryRaw);
  const fakeFetch = async (url) => {
    assert.equal(url, "directory.json");
    return { ok: true, status: 200, json: async () => directory };
  };

  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  await new AsyncFunction("document", "fetch", scriptMatch[1])(document, fakeFetch);

  const familyCards = root.findAll(
    (node) => node.tagName === "article" && node.className === "family",
  );
  assert.equal(familyCards.length, directory.length);

  const remangaCard = familyCards.find((card) =>
    card
      .findAll((n) => n.tagName === "h3")
      .some((h) => h.textContent === "MangaVerse Official Desktop Recipes"),
  );
  assert.ok(remangaCard, "expected Desktop recipes card");
  const remangaBadges = remangaCard.findAll((n) => n.className.split(" ").includes("badge"));
  assert.ok(remangaBadges.length >= 1, "expected platform badge on Desktop recipes card");
  assert.ok(remangaBadges.every((badge) => badge.textContent === "Desktop only"));
  const remangaActionLinks = remangaCard
    .findAll((n) => n.tagName === "nav" && n.className === "actions")
    .flatMap((nav) => nav.findAll((n) => n.tagName === "a"));
  assert.deepEqual(
    remangaActionLinks.map((a) => a.textContent),
    ["Add to desktop app"],
  );
  assert.ok(remangaActionLinks[0].href.startsWith("mangaverse://install-extension?url="));

  const webCard = familyCards.find((card) =>
    card
      .findAll((n) => n.tagName === "h3")
      .some((h) => h.textContent === "MangaVerse Official Web Recipes"),
  );
  assert.ok(webCard, "expected Web recipes card");
  const webBadges = webCard.findAll((n) => n.className.split(" ").includes("badge"));
  assert.ok(webBadges.length >= 1);
  assert.ok(webBadges.every((badge) => badge.textContent === "Web + Desktop"));
  const webActionNavs = webCard.findAll((n) => n.tagName === "nav" && n.className === "actions");
  assert.ok(webActionNavs.length >= 8, "expected action navs for all web shops");
  for (const nav of webActionNavs) {
    assert.deepEqual(
      nav.findAll((n) => n.tagName === "a").map((a) => a.textContent),
      ["Add to web app", "Add to desktop app"],
    );
  }

  const templateCard = familyCards.find((card) =>
    card
      .findAll((n) => n.tagName === "h3")
      .some((h) => h.textContent === "MangaVerse family recipe repo template"),
  );
  assert.ok(templateCard, "expected template card");
  assert.equal(
    templateCard.findAll((n) => n.className.split(" ").includes("badge")).length,
    0,
    "template card should not render a platform badge",
  );
});
