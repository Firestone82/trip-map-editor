import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { build } from "esbuild";
import { virtual } from "../scripts/build.mjs";

const read = (f) => fs.readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8");

async function load(entry) {
  const out = await build({
    stdin: { contents: entry, resolveDir: new URL("../src", import.meta.url).pathname },
    bundle: true,
    format: "esm",
    write: false,
    plugins: [virtual],
  });
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString("base64")}`);
}
const core = await load('export * from "./core.js"; export { EN } from "./i18n.js";');

const SAME = ["GPX", "Full HD"]; // written the same way in both languages
test("every text of the page has an English version", () => {
  const missing = new Set();
  for (const file of ["core", "edit", "plan", "film", "main"])
    for (const [, s] of read(`${file}.js`).matchAll(/\btr?\(\s*"((?:[^"\\]|\\.)*)"/g))
      if (!(s in core.EN)) missing.add(`${file}.js: ${s}`);
  const html = read("index.html")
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
  ]) {
    assert.ok(Math.abs(core.lngOf(core.mx(lng)) - lng) < 1e-9);
    assert.ok(Math.abs(core.latOf(core.my(lat)) - lat) < 1e-9);
  }
});
