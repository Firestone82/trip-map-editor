// Joins everything into one dist/index.html that also works offline from disk by double click.
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { type Plugin, build } from "esbuild";
import { compile } from "sass";

const root = new URL("../", import.meta.url);
const read = (f: string) => fs.readFileSync(new URL(f, root), "utf8");
const base64 = (f: string) => fs.readFileSync(new URL(f, root)).toString("base64");

/** All TypeScript sources of the page, as paths from the root of the project. */
export const sources = () =>
  fs
    .readdirSync(new URL("src/ts/", root), { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".d.ts"))
    .map((f) => `src/ts/${f.replaceAll("\\", "/")}`);

/** The page with its parts: <!-- include name.html --> stands for a file in src/html. */
export const readPage = (name = "index.html"): string =>
  read(`src/html/${name}`).replace(/<!-- include ([\w-]+\.html) -->/g, (_, part: string) => readPage(part).trimEnd());

// Font Awesome icons used by name in the sources
function collectIcons() {
  const src = sources().map(read).join("\n") + readPage();
  const icons: Record<string, [width: number, height: number, path: string]> = {};
  for (const file of fs.readdirSync(new URL("node_modules/@fortawesome/fontawesome-free/svgs/solid/", root))) {
    const name = file.replace(".svg", "");
    if (!src.includes(`"${name}"`)) continue;
    const svg = read(`node_modules/@fortawesome/fontawesome-free/svgs/solid/${file}`),
      size = svg.match(/viewBox="0 0 (\d+) (\d+)"/),
      path = svg.match(/ d="([^"]+)"/);
    if (!size || !path) throw new Error(`Unexpected form of the icon ${name}`);
    icons[name] = [+size[1], +size[2], path[1]];
  }
  return icons;
}

const LATIN =
  "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD";
const LATIN_EXT =
  "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0";
const fontFace = (weight: number, subset: string, range: string) =>
  `@font-face{font-family:"Open Sans";font-weight:${weight};src:url(data:font/woff2;base64,${base64(
    `node_modules/@fontsource/open-sans/files/open-sans-${subset}-${weight}-normal.woff2`,
  )}) format("woff2");unicode-range:${range}}`;

export const virtual: Plugin = {
  name: "virtual",
  setup(b) {
    b.onResolve({ filter: /^virtual:icons$/ }, () => ({ path: "icons", namespace: "virtual" }));
    b.onLoad({ filter: /^icons$/, namespace: "virtual" }, () => ({
      contents: `export default ${JSON.stringify(collectIcons())}`,
    }));
    // MapLibre builds its worker from its own source text, so it is put into the page as it is
    b.onResolve({ filter: /^maplibre-gl$/ }, () => ({ path: "maplibre", namespace: "virtual" }));
    b.onLoad({ filter: /^maplibre$/, namespace: "virtual" }, () => ({
      contents: "module.exports = window.maplibregl",
    }));
  },
};

// MapLibre 5.24 stops its queue of pictures with an error when a tile is cancelled right after it was asked for
function mapLibre() {
  const src = read("node_modules/maplibre-gl/dist/maplibre-gl.js"),
    bug = "e.abortController.signal.aborted?t--:";
  if (src.split(bug).length !== 2) throw new Error("MapLibre has changed, check whether its queue still needs the fix");
  return src.replace(bug, "!e.abortController||e.abortController.signal.aborted?t--:");
}

export async function buildPage() {
  const app = await build({
    entryPoints: [fileURLToPath(new URL("src/ts/main.ts", root))],
    bundle: true,
    minify: true,
    format: "iife",
    target: "chrome110",
    write: false,
    plugins: [virtual],
  });
  const script = (s: string) =>
      `<script>${s.replace(/<\/script/gi, "<\\/script").replace(/\/\/# sourceMappingURL.*$/m, "")}</script>`,
    style = (s: string) => `<style>${s}</style>`;
  const fonts = [400, 600, 700, 800]
    .flatMap((w) => [fontFace(w, "latin", LATIN), fontFace(w, "latin-ext", LATIN_EXT)])
    .join("");
  const css = [
    read("node_modules/maplibre-gl/dist/maplibre-gl.css"),
    fonts,
    compile(fileURLToPath(new URL("src/scss/main.scss", root)), { style: "compressed" }).css,
  ];
  const html = readPage()
    .replace("<!-- styles -->", () => css.map(style).join(""))
    .replace("<!-- scripts -->", () => script(mapLibre()) + script(app.outputFiles[0].text));
  fs.mkdirSync(new URL("dist/", root), { recursive: true });
  fs.writeFileSync(new URL("dist/index.html", root), html);
  return html.length;
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  console.log(`dist/index.html ${((await buildPage()) / 1e6).toFixed(2)} MB`);
