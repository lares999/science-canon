// Crawler meta tags (api/_lib/meta.js): each deep link unfurls as its own card, whatever the platform decoded.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, test } from "node:test";

process.env.VISVARUPA_DATA_DIR ??= fileURLToPath(new URL("../../web/public/data", import.meta.url));
const { getCanon } = await import("../_lib/data.js");
const { injectMeta, routeMeta } = await import("../_lib/meta.js");
const HAVE_DATA = existsSync(`${process.env.VISVARUPA_DATA_DIR}/api-index.json`);

const meta = async (u) => {
  const url = new URL(u, "https://visvarupa.vercel.app");
  return routeMeta(await getCanon(), url.pathname, url.searchParams);
};

describe("routeMeta", { skip: !HAVE_DATA && "run `uv run visvarupa compile` first" }, () => {
  test("verse, hub, chain, pack and page links get their own card", async () => {
    assert.match((await meta("/explore/bhagavad-gita/read/2?v=bg:2.19")).image, /type=verse&locus=bg%3A2\.19/);
    assert.match((await meta("/?hub=canon:concept/maya")).image, /type=hub/);
    assert.match((await meta("/explore/mahabharata?tab=chains&chain=chain-001")).image, /type=chain/);
    assert.match((await meta("/chains/ramayana/chain-003")).image, /type=chain&id=ram%3Achain-003/);
    assert.match((await meta("/explore/devi-mahatmya")).image, /type=pack&slug=devi-mahatmya/);
    assert.match((await meta("/cosmos")).image, /type=page&page=cosmos/);
  });

  test("an entity link unfurls as the entity, with its slash encoded or already decoded", async () => {
    for (const path of ["/explore/mahabharata/focus/mbh%3Aperson%2Fbhishma", "/explore/mahabharata/focus/mbh:person/bhishma"]) {
      const m = await meta(path);
      assert.match(m.image, /type=entity&id=mbh%3Aperson%2Fbhishma/, path);
      assert.match(m.title, /^Bhīṣma · Mahābhārata/);
    }
  });

  test("a Sūtra Path link unfurls as its traced path, its ids encoded or not", async () => {
    for (const qs of ["from=ashta%3Aperson%2Fashtavakra&to=mbh%3Aperson%2Fkarna", "from=ashta:person/ashtavakra&to=mbh:person/karna"]) {
      const m = await meta(`/paths?${qs}`);
      assert.match(m.title, /^Sūtra Path: Aṣṭāvakra → Karṇa/);
      assert.match(m.image, /type=path&from=ashta%3Aperson%2Fashtavakra&to=mbh%3Aperson%2Fkarna/);
      assert.match(m.description, /verse-cited hops/);
    }
    assert.match((await meta("/paths")).image, /type=page&page=paths/);
    assert.match((await meta("/paths?from=qwertyuiop&to=mbh:person/karna")).image, /type=page&page=paths|type=home/);
  });

  test("a concept link unfurls as its Concept Evolution card, by slug, by decoded id, or diacritic-free", async () => {
    for (const path of ["/concepts/maya", "/concepts/canon:concept/maya", "/concepts/canon%3Aconcept%2Fmaya"]) {
      const m = await meta(path);
      assert.match(m.title, /^Māyā across \d+ Sacred Texts · Concept Evolution/, path);
      assert.match(m.image, /type=concept&hub=maya/);
    }
    assert.match((await meta("/concepts/sakti")).title, /^Śakti across/);
    assert.match((await meta("/concepts/no-such-concept")).image, /type=page&page=concepts/);
  });

  test("unknown or invalid links fall back to the home card; tags are replaced, not duplicated", async () => {
    assert.match((await meta("/explore/nope")).image, /type=home/);
    assert.match((await meta("/explore/bhagavad-gita/read/2?v=bg:2.999")).image, /type=home/);
    const html = injectMeta('<html><head><title>x</title><meta property="og:title" content="x" /></head><body><div id="root"></div></body></html>',
      await meta("/explore/bhagavad-gita/read/2?v=bg:2.19"));
    assert.equal(html.match(/og:title/g).length, 1);
    assert.equal(html.match(/<title>/g).length, 1);
    assert.ok(html.includes('<div id="root"></div>'));
  });
});
