// /api/og end to end (data wiring + renderer): every card type, including the Sūtra Path and Concept Evolution cards.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, test } from "node:test";

process.env.VISVARUPA_DATA_DIR ??= fileURLToPath(new URL("../../web/public/data", import.meta.url));
const { GET } = await import("../og.js");
const HAVE_DATA = existsSync(`${process.env.VISVARUPA_DATA_DIR}/api-index.json`);

async function og(qs) {
  const r = await GET(new Request(`http://localhost/api/og?${qs}`));
  const b = new Uint8Array(await r.arrayBuffer());
  const dv = new DataView(b.buffer);
  return { r, b, w: dv.getUint32(16), h: dv.getUint32(20) };
}

describe("/api/og", { skip: !HAVE_DATA && "run `uv run visvarupa compile` first" }, () => {
  test("every card type renders a 1200×630 PNG", async () => {
    for (const qs of ["", "type=verse&locus=bg:2.19", "type=entity&id=mbh:person/bhishma", "type=hub&id=canon:concept/maya",
      "type=chain&id=mbh:chain-006", "type=pack&slug=yoga-sutras", "type=page&page=paths",
      "type=path&from=ashta:person/ashtavakra&to=mbh:person/karna", "type=concept&hub=maya", "type=concept&hub=sakti"]) {
      const { r, w, h } = await og(qs);
      assert.equal(r.status, 200, qs);
      assert.equal(r.headers.get("content-type"), "image/png", qs);
      assert.deepEqual([w, h], [1200, 630], qs);
      assert.equal(r.headers.get("x-og-fallback"), null, `${qs} fell back to the home card`);
    }
  });

  test("the path and concept cards carry the traced route and the concept's texts", async () => {
    const path = await GET(new Request("http://localhost/api/og?type=path&from=ashta%3Aperson%2Fashtavakra&to=mbh%3Aperson%2Fkarna&format=svg"));
    // text is drawn as shaped glyph outlines, so the card's words live in its accessible label
    assert.match(await path.text(), /aria-label="Aṣṭāvakra → Karṇa"/);
    const concept = await (await GET(new Request("http://localhost/api/og?type=concept&hub=maya&format=svg"))).text();
    assert.match(concept, /aria-label="Māyā · Vedic Saṃhitās → The Principal Upaniṣads → /); // canonical order
  });

  test("verse cards carry Devanāgarī, IAST and the English with its attribution", async () => {
    const { getCanon } = await import("../_lib/data.js");
    const { cardFor } = await import("../_lib/ogspec.js");
    const canon = await getCanon();
    const want = { "rv:1.1.1": "Study rendering · Viśvarūpa", "ks:ph.1": "Study rendering · Viśvarūpa", "bg:2.19": "Swami Swarupananda",
      "ys:1.2": "Swami Vivekananda", "dm:5.37": "Study rendering · Viśvarūpa" };
    for (const [locus, by] of Object.entries(want)) {
      const spec = await cardFor(canon, new URLSearchParams({ type: "verse", locus }));
      assert.match(spec.dev ?? "", /[ऀ-ॿ]/, `${locus} Devanāgarī`);
      assert.ok((spec.iast ?? "").length > 10, `${locus} IAST`);
      assert.ok((spec.en ?? "").length > 10, `${locus} English`);
      assert.equal(spec.enBy, by, locus);
      const { r, w } = await og(`type=verse&locus=${encodeURIComponent(locus)}`);
      assert.equal(r.status, 200, locus);
      assert.equal(w, 1200, locus);
    }
  });

  test("a path or concept that does not exist falls back to the home card", async () => {
    for (const qs of ["type=path&from=qwertyuiop&to=mbh:person/karna", "type=concept&hub=no-such-concept"]) {
      const { r, w } = await og(qs);
      assert.equal(r.status, 200);
      assert.equal(w, 1200);
      assert.equal(r.headers.get("x-og-fallback"), "1", qs);
    }
  });
});
