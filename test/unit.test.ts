import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { readPage, sources, virtual } from "../scripts/build.ts";
import type * as Dictionary from "../src/ts/i18n.ts";
import type * as Dom from "../src/ts/core/dom.ts";
import type * as Geo from "../src/ts/core/geo.ts";
import type * as Numbers from "../src/ts/core/math.ts";
import type * as Places from "../src/ts/film/places.ts";
import type * as Terrain from "../src/ts/services/terrain.ts";
import type * as Transport from "../src/ts/core/transport.ts";

type Core = Pick<typeof Dictionary, "EN"> &
  Pick<typeof Dom, "icon"> &
  typeof Geo &
  typeof Numbers &
  Pick<typeof Places, "rankPeaks"> &
  typeof Terrain &
  typeof Transport;

// the modules as the page gets them, icons included
async function load(entry: string): Promise<Core> {
  const out = await build({
    stdin: { contents: entry, resolveDir: fileURLToPath(new URL("../src/ts", import.meta.url)), loader: "ts" },
    bundle: true,
    format: "esm",
    write: false,
    plugins: [virtual],
  });
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString("base64")}`);
}
Object.assign(globalThis, { document: { createElement: () => ({ getContext: () => ({}) }) } }); // labels.ts measures texts on a canvas
const core = await load(`
  export * from "./core/geo.ts";
  export * from "./core/math.ts";
  export * from "./core/transport.ts";
  export * from "./services/terrain.ts";
  export { icon } from "./core/dom.ts";
  export { rankPeaks } from "./film/places.ts";
  export { EN } from "./i18n.ts";
`);

const SAME = ["GPX", "Full HD"]; // written the same way in both languages
test("every text of the page has an English version", () => {
  const missing = new Set<string>();
  for (const file of sources())
    for (const [, s] of fs
      .readFileSync(new URL(`../${file}`, import.meta.url), "utf8")
      .matchAll(/\btr?\(\s*"((?:[^"\\]|\\.)*)"/g))
      if (!(s in core.EN)) missing.add(`${file}: ${s}`);
  const html = readPage()
    .replace(/<(style|script|svg)[\s\S]*?<\/\1>/g, "")
    .replace(/<!--[\s\S]*?-->/g, "");
  for (const [, raw] of html.matchAll(/>([^<]+)</g)) {
    const s = raw.trim().replace(/\s+/g, " ");
    if (/[a-zá-ž]{3}/i.test(s) && !SAME.includes(s) && !(s in core.EN)) missing.add(`index.html: ${s}`);
  }
  assert.deepEqual([...missing], []);
});

test("every transport has a name, a colour of its own and an icon", () => {
  const modes = Object.values(core.MODES);
  assert.equal(new Set(modes.map((m) => m.c)).size, modes.length);
  for (const m of modes) {
    assert.ok(m.n in core.EN && m.hud in core.EN, m.n);
    assert.match(core.icon(m.ic), /<path d="[^"]+"/);
  }
});

test("a colour chosen in the settings wins over the default one", () => {
  assert.equal(core.colorOf("boat", {}), core.MODES.boat.c);
  assert.equal(core.colorOf("boat", { col: { boat: "#123456" } }), "#123456");
  assert.equal(core.colorOf("car", { col: { boat: "#123456" } }), core.MODES.car.c);
});

test("distances match the globe", () => {
  assert.ok(Math.abs(core.dist([14.42, 50.09], [16.61, 49.19]) - 187) < 2); // Prague – Brno
  assert.equal(core.lineKm([[14, 50]]), 0);
});

test("map coordinates convert there and back", () => {
  for (const [lng, lat] of [
    [14.42, 50.09],
    [-70.3, -33.4],
  ] as const) {
    assert.ok(Math.abs(core.lngOf(core.mx(lng)) - lng) < 1e-9);
    assert.ok(Math.abs(core.latOf(core.my(lat)) - lat) < 1e-9);
  }
});

test("only mountains that stand out get a name", () => {
  const z = 12,
    n = 2 ** z,
    x = 2180,
    y = 1460,
    metres = (core.EARTH * Math.cos(core.latOf(y / n) * core.RAD)) / n / 256, // size of a pixel of the tile
    at = (px: number, py: number) => ({ u: (x + px / 256) / n, v: (y + py / 256) / n }),
    cones = [
      [80, 80, 3000],
      [200, 80, 2500],
    ],
    h = new Float32Array(65536);
  for (let j = 0; j < 256; j++)
    for (let i = 0; i < 256; i++)
      h[j * 256 + i] = Math.max(1000, ...cones.map(([a, b, top]) => top - Math.hypot(i - a, j - b) * metres * 0.7));
  core.Dem.T.set(core.Dem.key(z, x, y), { h });
  const peak = (n: string, px: number, py: number, ele: number) => ({ n, ele, pr: 0, far: 0, ...at(px, py) }),
    L = [
      peak("Shoulder", 88, 80, 2850),
      peak("Neighbour", 200, 80, 2500),
      peak("Main", 80, 80, 3000),
      peak("On the slope", 80, 110, 2450),
      peak("Plain", 150, 200, 1000),
    ],
    road = at(128, 200);
  core.rankPeaks({ parts: [{ i0: 0, i1: 1 }], U: [road.u, road.u], V: [road.v, road.v] }, L);
  const named = L.filter((q) => q.far > 0).sort((a, b) => a.pr - b.pr);
  assert.deepEqual(
    named.map((q) => q.n),
    ["Main", "Neighbour"],
  );
  assert.ok(named[0].far > named[1].far, "the higher one is seen from farther away");
});
