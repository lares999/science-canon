// GET /api/og – 1200×630 PNG share cards (obsidian & gold), rendered from the compiled data with resvg.
//   /api/og                              home: Viśvarūpa · 9 Sacred Texts · 138,214 Verses · …
//   /api/og?type=verse&locus=bg:2.19     verse: locus pill, Devanāgarī, IAST, English where verse-aligned, parallels
//   /api/og?type=entity&id=…  ·  type=hub&id=canon:…  ·  type=chain&id=mbh:chain-001  ·  type=pack&slug=…  ·  type=page&page=cosmos
//   &format=svg returns the SVG source (debugging). An unknown target falls back to the home card (header x-og-fallback).
import { getCanon } from "./_lib/data.js";
import { ogSvg, renderOgPng } from "./_lib/ogcard.js";
import { cardFor, homeCard } from "./_lib/ogspec.js";

export async function GET(request) {
  const q = new URL(request.url).searchParams;
  const canon = await getCanon(request);
  let card = null;
  try {
    card = await cardFor(canon, q);
  } catch {
    card = null; // an invalid locus or a missing shard: still answer with an image
  }
  const fallback = !card;
  card ??= homeCard(canon);
  const headers = {
    "cache-control": "public, max-age=3600, s-maxage=604800, stale-while-revalidate=86400",
    "access-control-allow-origin": "*",
    ...(fallback && q.get("type") && q.get("type") !== "home" ? { "x-og-fallback": "1" } : {}),
  };
  if (q.get("format") === "svg") return new Response(ogSvg(card), { headers: { ...headers, "content-type": "image/svg+xml; charset=utf-8" } });
  const png = await renderOgPng(card);
  return new Response(png, { headers: { ...headers, "content-type": "image/png", "content-length": String(png.byteLength) } });
}
export const HEAD = GET;
