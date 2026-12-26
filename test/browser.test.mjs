import assert from "node:assert/strict";
import fs from "node:fs";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { mockServices } from "./mocks.mjs";

let browser, page;
const errors = [];

const trip = () =>
  page.evaluate(() => ({
    names: tripEditor.P.pts.map((q) => q.name),
    modes: tripEditor.P.legs.map((l) => l.mode),
    selected: tripEditor.ui.sel,
  }));
const solved = () => page.waitForFunction(() => tripEditor.P.legs.every((l) => l.st === "ok"));
const filmReady = () =>
  page.waitForFunction(
    () => tripEditor.film.plan && !tripEditor.film.stale && document.getElementById("busy").hidden,
    null,
    { timeout: 120000 },
  );
// a place on the screen in the middle of a leg
const middleOf = (leg) =>
  page.evaluate((leg) => {
    const g = tripEditor.P.legs[leg].g,
      p = tripEditor.map.project(g[Math.floor(g.length / 2)]),
      r = tripEditor.map.getContainer().getBoundingClientRect();
    return [p.x + r.left, p.y + r.top];
  }, leg);

const STOPS = [
  ["Alfa", 14.0, 50.0],
  ["Beta", 14.3, 50.12],
  ["Gama", 14.62, 50.02],
  ["Delta", 14.95, 50.14],
];

before(async () => {
  browser = await chromium.launch({
    ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" }),
    args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
  });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "en-US" });
  await mockServices(context);
  await context.addInitScript(() => delete window.showSaveFilePicker); // files are saved as downloads
  page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(new URL("../dist/index.html", import.meta.url).href);
  await page.waitForFunction(() => tripEditor.map.loaded());
  await page.click("#s1");
  await page.evaluate((stops) => {
    const e = tripEditor,
      modes = ["car", "boat", "walk"];
    e.setTrip({
      name: "Test trip",
      pts: stops.map(([name, ...ll], i) => ({ id: "p" + i, ll, name, stop: true, ic: "location-dot", pause: null })),
      legs: modes.map((mode, i) => ({ id: "l" + i, mode, st: "wait", g: [], km: 0 })),
    });
    e.map.jumpTo({ center: [14.47, 50.07], zoom: 9 });
    e.refresh();
    e.P.legs.forEach(e.solve);
  }, STOPS);
  await solved();
});
after(() => browser?.close());

test("the page follows the language of the browser", async () => {
  assert.equal(await page.innerText("#go"), "Create map and route");
});

test("left click on the route chooses the part in the list", async () => {
  await page.mouse.click(...(await middleOf(1)));
  assert.equal((await trip()).selected, "p1");
  assert.match(await page.innerText(".leg.sel"), /km/);
});

test("right click on the route adds a stop there", async () => {
  await page.mouse.click(...(await middleOf(1)), { button: "right" });
  assert.deepEqual(await page.locator("#menu button").allInnerTexts(), ["Add a stop here", "Delete this part"]);
  await page.locator("#menu button").first().click();
  await page.fill("#pn", "Harbour");
  await page.click("#pok");
  await solved();
  assert.deepEqual((await trip()).names, ["Alfa", "Beta", "Harbour", "Gama", "Delta"]);
  assert.deepEqual((await trip()).modes, ["car", "boat", "boat", "walk"]);
});

test("dragging the route leads it another way", async () => {
  const [x, y] = await middleOf(0),
    before = await page.evaluate(() => tripEditor.P.legs[0].km);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 20, y + 60, { steps: 6 });
  await page.mouse.up();
  await solved();
  const now = await trip();
  assert.deepEqual(now.modes, ["car", "car", "boat", "boat", "walk"]);
  assert.equal(now.names[1], "", "a bend is not a stop");
  assert.notEqual(await page.evaluate(() => tripEditor.P.legs[0].km), before);
});

test("right click deletes a part and undo brings it back", async () => {
  await page.mouse.click(...(await middleOf(4)), { button: "right" });
  await page.locator("#menu button").last().click();
  assert.deepEqual((await trip()).names, ["Alfa", "", "Beta", "Harbour", "Gama"]);
  await page.click("#undo");
  assert.deepEqual((await trip()).names, ["Alfa", "", "Beta", "Harbour", "Gama", "Delta"]);
});

for (const [view, lines] of [
  ["all", ["done"]],
  ["focus", ["done", "dim"]],
  ["part", ["done"]],
])
  test(`film, view "${view}": labels keep free of each other and of the vehicle, zoom only while standing`, async () => {
    await page.click("#tabFilm");
    await page.evaluate((view) => {
      tripEditor.film.auto = false;
      tripEditor.P.set.view = view;
      tripEditor.film.stale = true;
      tripEditor.showTab("film");
    }, view);
    await filmReady();
    const seen = await page.evaluate(() => {
      const { film, camPoint, stopState, tagRect } = tripEditor,
        F = film.plan,
        problems = [];
      const over = (a, b) =>
        Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 10 && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 10;
      for (let t = 0; t < F.T; t += 0.25) {
        const c = F.cam(t),
          q = F.at(F.kmAt(t)),
          p = camPoint(c, q.u, q.v, q.z),
          boxes = t > F.t1 && c.o < 0.5 ? [["vehicle", [p.x - 80, p.y - 215, p.x + 80, p.y - 20]]] : [];
        for (const s of F.stops) {
          const st = stopState(F, s, t, c),
            a = camPoint(c, s.u, s.v, s.z);
          if (st.a > 0.35 && a.d > 0) boxes.push([s.name, tagRect(s, a.x, a.y, st.of)]);
        }
        boxes.forEach(([n, a], i) =>
          boxes.slice(0, i).forEach(([m, b]) => over(a, b) && problems.push(`${t} s: ${n} over ${m}`)),
        );
      }
      // the camera keeps its distance while the vehicle moves
      for (const r of F.parts)
        for (let t = r.t0 + 0.2; t < r.t1 - 0.4; t += 0.25)
          if (Math.abs(Math.log2(F.cam(t + 0.2).D / F.cam(t).D)) > 0.01) problems.push(`${t} s: zoom during the ride`);
      const r = F.parts[2],
        t = (r.t0 + r.t1) / 2,
        lines = F.lines(t, F.kmAt(t)).filter((l) => l.kind === "done");
      return {
        problems,
        strong: lines.filter((l) => l.o > 0.9).length,
        faint: lines.filter((l) => l.o < 0.9).length,
        from: Math.min(...lines.map((l) => l.a)),
        parts: F.parts.map((r) => r.k0),
      };
    });
    assert.deepEqual(seen.problems, []);
    assert.equal(seen.strong, 1);
    assert.equal(seen.faint, lines.length - 1);
    assert.equal(seen.from, seen.parts[{ all: 0, focus: 1, part: 2 }[view]]);
  });

test("a video can be saved", async () => {
  const file = page.waitForEvent("download", { timeout: 120000 });
  await page.evaluate(() => {
    Object.assign(tripEditor.P.set, { res: 720, fps: 30 });
    tripEditor.saveVideo([8, 8.5]);
  });
  const data = fs.readFileSync(await (await file).path());
  assert.equal(data.toString("latin1", 4, 8), "ftyp");
  assert.ok(data.includes("avc1") && data.length > 5000);
});

test("nothing failed on the page", () => assert.deepEqual(errors, []));
