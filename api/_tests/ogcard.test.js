// node --test api/_tests/ogcard.test.js — the OG card renderer (no network, no compiled data needed)
import assert from "node:assert/strict";
import { test } from "node:test";
import { covers, ogSvg, OG_HEIGHT, OG_WIDTH, renderOgPng } from "../_lib/ogcard.js";

const DEV = "य एनं वेत्ति हन्तारं यश्चैनं मन्यते हतम् । उभौ तौ न विजानीतो नायं हन्ति न हन्यते ॥";
const IAST = "ya enaṃ vetti hantāraṃ yaścainaṃ manyate hatam | ubhau tau na vijānīto nāyaṃ hanti na hanyate ||";

const CARDS = {
  home: { type: "home", title: "Viśvarūpa", subtitle: "9 Sacred Texts · 138,214 Verses · 171,627 Cited Connections",
    stats: [{ value: "9", label: "Sacred Texts" }, { value: "138,214", label: "Verses" }] },
  verse: { type: "verse", title: "Bhagavad Gītā 2.19", locus: "bg:2.19", eyebrow: "Bhagavad Gītā · Chapter 2 · Kṛṣṇa → Arjuna",
    dev: DEV, iast: IAST, bridges: ["mbh:6.24.19", "up:katha.1.2.19"] },
  verseEnglish: { type: "verse", title: "Yoga Sūtras 1.2", locus: "ys:1.2", dev: "योगश्चित्तवृत्तिनिरोधः", iast: "yogaścittavṛttinirodhaḥ",
    en: "Yoga is restraining the mind-stuff (Chitta) from taking various forms (Vrittis).", enBy: "Swami Vivekananda (tr.)" },
  verseCited: { type: "verse", title: "Mahābhārata 6.24.19", locus: "mbh:6.24.19", subtitle: "Cited by address in the BORI Critical Edition" },
  entity: { type: "entity", title: "Bhīṣma", eyebrow: "Person · Mahābhārata", locus: "mbh:1.1.53",
    stats: [{ value: "1,843", label: "mentions" }, { value: "3", label: "Sacred Texts" }], bridges: ["gita:person/bhishma"] },
  hub: { type: "hub", title: "Māyā", subtitle: "Upaniṣads · Bhagavad Gītā · Devī Māhātmya" },
  chain: { type: "chain", title: "Śūrpaṇakhā's complaint → Abduction of Sītā",
    steps: Array.from({ length: 10 }, (_, i) => ({ label: `Hop ${i + 1} of the Rāmopākhyāna`, locus: `mbh:3.${261 + i}.1` })) },
  pack: { type: "pack", title: "Devī Māhātmya", subtitle: "The Goddess defeats the asuras.", stats: [{ value: "588", label: "verses" }], accent: "#c4534a" },
  page: { type: "page", title: "The 3D Cosmos" },
};

/** PNG signature + IHDR dimensions */
function pngSize(buf) {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  assert.deepEqual([...buf.subarray(0, 8)], sig, "PNG signature");
  assert.equal(String.fromCharCode(...buf.subarray(12, 16)), "IHDR");
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  return [dv.getUint32(16), dv.getUint32(20)];
}

for (const [name, card] of Object.entries(CARDS)) {
  test(`renders a ${OG_WIDTH}×${OG_HEIGHT} PNG: ${name}`, async () => {
    const png = await renderOgPng(card);
    assert.ok(png instanceof Uint8Array && png.length > 10_000, "non-trivial PNG");
    assert.deepEqual(pngSize(png), [1200, 630]);
    assert.ok(png.length < 300_000, `under WhatsApp's ~300 KB preview limit (${png.length} B)`);
  });
}

test("very long inputs still render (wrapped, fitted, ellipsized – never thrown)", async () => {
  const long = { type: "entity", title: "Kṛṣṇa-Vāsudeva-Govinda ".repeat(30), eyebrow: "x".repeat(500),
    subtitle: "Śakti ".repeat(400), stats: [{ value: "1".repeat(60), label: "y".repeat(200) }], bridges: Array(40).fill("mbh:1.1.1") };
  assert.deepEqual(pngSize(await renderOgPng(long)), [1200, 630]);
  const verse = { type: "verse", title: "T", locus: "bg:2.19", dev: `${DEV} `.repeat(12), iast: `${IAST} `.repeat(12), en: "word ".repeat(600) };
  assert.deepEqual(pngSize(await renderOgPng(verse)), [1200, 630]);
  const chain = { type: "chain", title: "c", steps: Array.from({ length: 40 }, (_, i) => ({ label: "a very long hop label ".repeat(8), locus: `mbh:1.${i}.1` })) };
  assert.deepEqual(pngSize(await renderOgPng(chain)), [1200, 630]);
});

test("missing / odd fields fall back without throwing", async () => {
  assert.deepEqual(pngSize(await renderOgPng({ type: "verse", title: "" })), [1200, 630]);
  assert.deepEqual(pngSize(await renderOgPng(/** @type {any} */ ({ type: "nonsense", title: 42 }))), [1200, 630]);
});

test("inputs never reach the SVG as markup", () => {
  const svg = ogSvg({ type: "page", title: `<script>alert("x")</script>`, subtitle: `"><image href=x onerror=y>`, eyebrow: "</svg>" });
  assert.ok(!/<script/i.test(svg), "no <script>");
  assert.ok(!svg.includes(`"><image href=x`), "attribute breakout escaped");
  assert.equal((svg.match(/<\/svg>/g) ?? []).length, 1, "one closing </svg>");
  assert.ok(svg.includes("&lt;script&gt;"), "title text escaped in <title>");
});

test("faces cover IAST and Devanāgarī (with fallback)", () => {
  assert.ok(covers("display", "Viśvarūpa Kṛṣṇa Śakti Bhīṣma Laṅkā Ñ ḥ ṃ"));
  assert.ok(covers("italic", "yogaścittavṛttinirodhaḥ"));
  assert.ok(covers("deva", "य एनं वेत्ति हन्तारं ॥ ॐ"));
  assert.ok(covers("mono", "bg:2.19 mbh:6.24.19 ṚṢ↔", { fallback: true }));
});

test("Devanāgarī is shaped (conjunct clusters, not one glyph per code point)", () => {
  // क्ष is one shaped conjunct in Tiro: fewer outlined glyphs than code points
  const svg = ogSvg({ type: "verse", title: "t", dev: "क्ष्म्य" });
  const uses = (svg.match(/<use href="#de/g) ?? []).length;
  assert.ok(uses > 0 && uses < [..."क्ष्म्य"].length, `shaped: ${uses} glyphs for ${[..."क्ष्म्य"].length} code points`);
});
