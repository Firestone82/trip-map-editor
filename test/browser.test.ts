import assert from "node:assert/strict";
import fs from "node:fs";
import { after, before, test } from "node:test";
import { type Browser, type Page, chromium } from "playwright-core";
import type { FilmSettings, LngLat, Mode, Rect } from "../src/ts/types.ts";
import type * as Main from "../src/ts/main.ts";
import { mockServices } from "./mocks.ts";

// window.tripEditor of the page
declare const tripEditor: typeof Main.tripEditor;

let browser: Browser, page: Page;
const errors: string[] = [];

const trip = () =>
  page.evaluate(() => ({
    names: tripEditor.P.pts.map((q) => q.name),
    modes: tripEditor.P.legs.map((l) => l.mode),
    selected: tripEditor.ui.sel,
  }));
const solved = () => page.waitForFunction(() => tripEditor.P.legs.every((l) => l.st === "ok"));
const filmReady = () =>
  page.waitForFunction(
    () => tripEditor.film.plan && !tripEditor.film.stale && document.getElementById("busy")!.hidden,
    null,
    { timeout: 120000 },
  );
// a place on the screen in the middle of a leg
const middleOf = (leg: number) =>
  page.evaluate((leg): [number, number] => {
    const g = tripEditor.P.legs[leg].g!,
      p = tripEditor.map.project(g[Math.floor(g.length / 2)]),
      r = tripEditor.map.getContainer().getBoundingClientRect();
    return [p.x + r.left, p.y + r.top];
  }, leg);

const film = async (set: Partial<FilmSettings>) => {
  await page.click("#tabFilm");
  await page.evaluate((set) => {
    tripEditor.film.auto = false;
    Object.assign(tripEditor.P.set, set);
    tripEditor.film.stale = true;
    tripEditor.showTab("film");
  }, set);
  await filmReady();
};

const STOPS: [name: string, ...LngLat][] = [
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
  page.setDefaultTimeout(150000); // without a graphics card one picture takes seconds
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(new URL("../dist/index.html", import.meta.url).href);
  await page.waitForFunction(() => tripEditor.map.loaded());
  await page.click("#s1");
  await page.evaluate((stops) => {
    const e = tripEditor,
      modes: Mode[] = ["car", "boat", "walk"];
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
] as const)
  test(`film, view "${view}": labels keep free of each other and of the vehicle, zoom only while standing`, async () => {
    await film({ view, cam: "follow" });
    const seen = await page.evaluate(() => {
      const { film, camPoint, stopState, tagRect } = tripEditor,
        F = film.plan!,
        problems: string[] = [];
      const over = (a: Rect, b: Rect) =>
        Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 10 && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 10;
      for (let t = 0; t < F.T; t += 0.25) {
        const c = F.cam(t),
          q = F.at(F.kmAt(t)),
          p = camPoint(c, q.u, q.v, q.z),
          boxes: [string, Rect][] =
            t > F.t1 && c.o < 0.5 ? [["vehicle", [p.x - 80, p.y - 215, p.x + 80, p.y - 20]]] : [];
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

for (const cam of ["still", "follow", "chase"] as const)
  test(`camera "${cam}": moves calmly and keeps the vehicle in the picture`, async () => {
    await film({ view: "focus", cam });
    const seen = await page.evaluate(() => {
      const { film, camPoint } = tripEditor,
        F = film.plan!,
        out = {
          problems: [] as string[],
          fastest: 0,
          turn: 0,
          travels: 0,
          shortest: Math.min(...F.parts.map((r) => r.t1 - r.t0)),
        };
      for (const r of F.parts)
        for (let t = r.t0; t < r.t1; t += 0.25) {
          const c = F.cam(t),
            d = F.cam(t + 1 / 30),
            q = F.at(F.kmAt(t)),
            p = camPoint(c, q.u, q.v, q.z),
            g = camPoint(d, c.u, c.v, c.el); // the ground in the middle of the picture one frame later
          if (p.x < 300 || p.x > 3540 || p.y < 300 || p.y > 1900) problems(t);
          out.fastest = Math.max(out.fastest, Math.hypot(g.x - 1920, g.y - 1080) / 3840);
          out.turn = Math.max(out.turn, Math.abs(d.b - c.b) * 30);
        }
      function problems(t: number) {
        out.problems.push(`${t} s: the vehicle is out of the picture`);
      }
      const r = F.parts[0],
        a = F.cam(r.t0 + 1),
        b = F.cam(r.t1 - 1);
      const way = camPoint({ ...a, b: 0, p: 0, el: 0 }, b.u, b.v, 0); // seen from above
      out.travels = Math.hypot(way.x - 1920, way.y - 1080) / 3840;
      return out;
    });
    assert.deepEqual(seen.problems, []);
    assert.ok(seen.fastest < 0.0065, `the ground moves ${seen.fastest} of the picture width in a frame`);
    assert.ok(seen.turn < 22, `the camera turns ${seen.turn}° in a second`);
    assert.ok(seen.shortest > 5, `the shortest part takes ${seen.shortest} s`);
    if (cam !== "still") assert.ok(seen.travels > 0.5, "the camera goes along with the vehicle");
  });

test("a change of settings shows that the animation is being prepared", async () => {
  await film({ cam: "follow" });
  await page.click("[data-seg=cam] [data-v=chase]");
  const now = await page.evaluate(() => ({
    sign: !document.getElementById("busy")!.hidden,
    option: document.querySelector("[data-seg=cam]")!.classList.contains("wait"),
    button:
      (document.getElementById("mp4") as HTMLButtonElement).disabled &&
      document.getElementById("mp4")!.innerText.trim(),
  }));
  assert.deepEqual(now, { sign: true, option: true, button: "Preparing the animation…" });
  await filmReady();
  assert.equal(await page.innerText("#mp4"), "Save video");
  assert.equal(await page.locator(".wait").count(), 0);
});

test("the options fit on one line", async () => {
  for (const lang of ["cs", "en"]) {
    await page.click(`#lang [data-l=${lang}]`);
    await page.waitForFunction((l) => window.tripEditor && document.documentElement.lang === l, lang);
    await page.click("#tabFilm");
    const tall = await page.locator(".seg button").evaluateAll((L) =>
      L.filter((b) => {
        const s = b.querySelector("span") || b,
          r = document.createRange();
        r.selectNodeContents(s);
        return r.getClientRects().length > 1 || b.scrollWidth > b.clientWidth + 1;
      }).map((b) => b.textContent),
    );
    assert.deepEqual(tall, [], lang);
  }
  await filmReady();
});

test("a video can be saved", async () => {
  const file = page.waitForEvent("download", { timeout: 300000 });
  await page.evaluate(() => {
    Object.assign(tripEditor.P.set, { res: "720", fps: "30" });
    void tripEditor.saveVideo([8, 8.5]);
  });
  const data = fs.readFileSync(await (await file).path());
  assert.equal(data.toString("latin1", 4, 8), "ftyp");
  assert.ok(data.includes("avc1") && data.length > 5000);
});

test("while saving, the map fills the window and saving can be stopped", async () => {
  const done = page.evaluate(() => tripEditor.saveVideo([8, 40]));
  await page.waitForSelector("#render:not([hidden])");
  const box = await page.locator("#view").boundingBox();
  assert.equal(Math.round(box!.width), 1280);
  assert.equal(await page.isVisible("#panel"), false);
  await page.evaluate(() => document.querySelector<HTMLElement>("#render button")!.click()); // a slow computer draws too long for a real click
  assert.equal(await done, false);
  assert.equal(await page.isVisible("#panel"), true);
  assert.equal(await page.isVisible("#render"), false);
});

test("the line can be made thinner without preparing the film again", async () => {
  await page.evaluate(() => {
    const s = document.getElementById("sLine") as HTMLInputElement;
    s.value = "0.5";
    s.dispatchEvent(new Event("input"));
  });
  assert.equal(await page.evaluate(() => tripEditor.film.plan!.S.line), 0.5);
  assert.equal(await page.isVisible("#busy"), false);
});

test("nothing failed on the page", () => assert.deepEqual(errors, []));
