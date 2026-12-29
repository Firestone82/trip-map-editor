// npm run demo: records docs/demo.gif, the example in README.md. Needs a build, Chrome (or CHROME=/path/to/chrome),
// ffmpeg and the internet, because the maps come from the real services.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type BrowserContext, chromium } from "playwright-core";
import type * as Main from "../src/ts/main.ts";

declare const tripEditor: typeof Main.tripEditor; // window.tripEditor of the page

const FPS = 8,
  EDITOR = 2.5, // seconds with the editing map at the start
  FILM = 12, // seconds with the film, played faster than in the editor
  LENGTH = 45, // seconds of the film itself
  LIMIT = 6e6; // bytes, so that the README opens quickly
const OUT = fileURLToPath(new URL("../docs/demo.gif", import.meta.url));

export async function record(out = OUT, prepare?: (context: BrowserContext) => Promise<void>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "trip-demo-")),
    browser = await chromium.launch({
      ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" }),
      args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
    });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: "en-US" });
    await prepare?.(context);
    const page = await context.newPage();
    page.setDefaultTimeout(180000); // without a graphics card one picture takes seconds
    await page.goto(new URL("../dist/index.html", import.meta.url).href);
    await page.click("#s3"); // the sample trip
    await page.waitForFunction(() => tripEditor.P.legs.every((l) => l.st !== "wait"));
    if (await page.evaluate(() => tripEditor.P.legs.some((l) => l.st === "fail")))
      throw new Error("A part of the sample trip was not found, try again later");
    await page.waitForTimeout(1500); // the map moves to the route
    await page.waitForFunction(() => tripEditor.map.areTilesLoaded());
    await page.screenshot({ path: path.join(dir, "editor.png") });

    await page.evaluate((len) => {
      tripEditor.film.auto = false;
      tripEditor.P.set.len = len;
      tripEditor.setSize(1280, 720); // the picture is made smaller anyway
    }, LENGTH);
    await page.click("#go");
    await page.waitForFunction(() => !tripEditor.film.stale && document.getElementById("busy")!.hidden);
    const [from, to] = await page.evaluate(() => [
        Math.max(0, tripEditor.film.plan!.t1 - 4),
        tripEditor.film.plan!.T - 0.5,
      ]),
      count = FILM * FPS;
    for (let i = 0; i < count; i++) {
      const whole = await page.evaluate(
        async (t) => {
          const whole = await tripEditor.settle(t, 30000);
          tripEditor.show(t);
          return whole;
        },
        from + ((to - from) * i) / (count - 1),
      );
      if (!whole) console.warn(`Picture ${i}: the map was not loaded in time`);
      await page.screenshot({ path: path.join(dir, `film-${String(i).padStart(3, "0")}.png`) });
    }
  } finally {
    await browser.close();
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  // aerial pictures make large files: the widest picture that fits the limit wins
  for (const width of [800, 720, 640, 560, 480]) {
    execFileSync("ffmpeg", [
      ...["-y", "-loglevel", "error"],
      ...["-loop", "1", "-framerate", String(FPS), "-t", String(EDITOR), "-i", path.join(dir, "editor.png")],
      ...["-framerate", String(FPS), "-i", path.join(dir, "film-%03d.png")],
      "-filter_complex",
      `[0:v][1:v]concat=n=2,scale=${width}:-1:flags=lanczos,split[a][b];` +
        "[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle",
      out,
    ]);
    if (fs.statSync(out).size < LIMIT) break;
  }
  fs.rmSync(dir, { recursive: true });
  console.log(`${path.relative(process.cwd(), out)} ${(fs.statSync(out).size / 1e6).toFixed(1)} MB`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await record();
