import type { BaseMap, LngLat, Mode, Trip } from "./types.ts";
import { initSearch } from "./editor/search.ts";
import { initEditor } from "./editor/edit.ts";
import { fillSettings, initSettings, showTab } from "./film/settings.ts";
import { $, download, icon, toast } from "./core/dom.ts";
import { fileName } from "./core/text.ts";
import { MODES, colorOf } from "./core/transport.ts";
import { closePop, refresh } from "./editor/edit.ts";
import { gpxText, openFile } from "./editor/files.ts";
import { addDrawn, fit, map, ready, showBase } from "./editor/map.ts";
import { STORE, newLeg, newPt, redoS, remember, solve, store, travel, undoS } from "./editor/trip.ts";
import { blocked, camPoint, eyeOf } from "./film/camera.ts";
import { ctxO, place, setPlay, setSize, settle, show } from "./film/film.ts";
import { stopState, tagRect } from "./film/labels.ts";
import { overlay } from "./film/overlay.ts";
import { buildPlan } from "./film/plan.ts";
import { saveImage, saveVideo } from "./film/save.ts";
import { lang, setLang, t, translatePage } from "./i18n.ts";
import { P, S_, film, setTrip, ui } from "./state.ts";

translatePage(document.body);
/* ---------- putting it together ---------- */
document
  .querySelectorAll<HTMLElement>("[data-i]")
  .forEach((b) => (b.innerHTML = icon(b.dataset.i!) + (b.textContent ? `<span>${b.textContent}</span>` : "")));
$("play").innerHTML = icon("play");
$("modes").innerHTML = (Object.entries(MODES) as [Mode, (typeof MODES)[Mode]][])
  .map(
    ([k, m]) => `<button data-m="${k}" style="--c:${colorOf(k, P.set)}">${icon(m.ic)}<span>${t(m.n)}</span></button>`,
  )
  .join("");
const pickMode = (m: Mode) => {
  ui.mode = m;
  document
    .querySelectorAll<HTMLElement>("#modes button")
    .forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.m === m)));
  if ($("trails").checked) showBase();
  store();
};
$("modes").onclick = (e) => {
  const b = (e.target as Element).closest("button");
  if (b) pickMode(b.dataset.m as Mode);
};
$("bases").onclick = (e) => {
  const b = (e.target as Element).closest("button");
  if (b) {
    ui.base = b.dataset.b as BaseMap;
    showBase();
  }
};
$("trails").onchange = showBase;
$("undo").onclick = () => travel(undoS, redoS);
$("redo").onclick = () => travel(redoS, undoS);
$("clear").onclick = () => {
  remember();
  setTrip({ set: P.set });
  ui.sel = null;
  $("name").value = "";
  closePop();
  refresh();
  $("start").hidden = false;
  toast(t("Cesta je smazaná."), {
    act: t("Vrátit"),
    fn: () => {
      travel(undoS, redoS);
      $("start").hidden = !!P.pts.length;
    },
  });
};
addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || /INPUT|SELECT/.test((e.target as Element).tagName) || !$("film").hidden) return;
  const k = e.key.toLowerCase();
  if (k === "z" && !e.shiftKey) {
    e.preventDefault();
    travel(undoS, redoS);
  } else if (k === "y" || k === "z") {
    e.preventDefault();
    travel(redoS, undoS);
  }
});
$("name").oninput = () => {
  P.name = $("name").value;
  store();
  if (film.plan && !$("film").hidden && !film.play) overlay(ctxO, film.t);
};
$("open").onclick = $("s2").onclick = () => $("file").click();
$("file").onchange = () => {
  const f = $("file").files?.[0];
  $("file").value = "";
  if (f) openFile(f);
};
$("save").onclick = () =>
  P.pts.length
    ? download(new Blob([JSON.stringify(P)], { type: "application/json" }), fileName(P.name) + ".json")
    : toast(t("Nejdřív přidejte body cesty."));
$("gpx").onclick = () =>
  P.legs.length
    ? download(new Blob([gpxText()], { type: "application/gpx+xml" }), fileName(P.name) + ".gpx")
    : toast(t("Nejdřív přidejte aspoň dva body."));
let depth = 0;
addEventListener("dragenter", (e) => {
  e.preventDefault();
  depth++;
  $("drop").hidden = false;
});
addEventListener("dragleave", () => {
  if (--depth <= 0) $("drop").hidden = true;
});
addEventListener("dragover", (e) => e.preventDefault());
addEventListener("drop", (e) => {
  e.preventDefault();
  depth = 0;
  $("drop").hidden = true;
  const f = e.dataTransfer?.files[0];
  if (f && $("render").hidden) openFile(f);
});

$("s1").onclick = () => {
  $("start").hidden = true;
  toast(t("Klikněte na místo, kde cesta začíná."));
};
$("s3").onclick = () => {
  remember();
  const q = (n: string, ll: LngLat, ic: string, stop = true) => newPt(ll, { name: n, ic, stop });
  setTrip({
    name: "Z Prahy na Karlštejn",
    set: P.set,
    pts: [
      q("Praha hlavní nádraží", [14.43597, 50.08318], "train"),
      q("Karlštejn, nádraží", [14.17575, 49.93372], "train"),
      q("Hrad Karlštejn", [14.18815, 49.93925], "chess-rook"),
      q("Svatý Jan pod Skalou", [14.13406, 49.96865], "church"),
      q("Beroun", [14.07305, 49.9632], "flag-checkered"),
    ],
    legs: (["train", "walk", "walk", "bike"] as const).map((m) => newLeg(m)),
  });
  $("name").value = P.name;
  $("start").hidden = true;
  refresh();
  P.legs.forEach(solve);
  fit();
};
document.querySelectorAll<HTMLElement>("#lang button").forEach((b) => {
  b.setAttribute("aria-pressed", String(b.dataset.l === lang));
  b.onclick = () => b.dataset.l !== lang && setLang(b.dataset.l!);
});
$("play").onclick = () => film.plan && setPlay(!film.play);
$("seek").oninput = () => {
  if (!film.plan) return;
  setPlay(false);
  show((+$("seek").value / 1000) * film.plan.T);
};
$("mp4").onclick = () => film.plan && $("busy").hidden && saveVideo();
$("png").onclick = () => film.plan && $("busy").hidden && saveImage();
addEventListener("beforeunload", (e) => {
  if (!$("render").hidden || ($("dlg").open && !$("dlg").querySelector("progress")!.hidden)) e.preventDefault();
});
initEditor();
initSearch();
initSettings();
setSize(1920, 1080);
fillSettings();
/* the last trip comes back after closing the window */
try {
  const j = JSON.parse(localStorage.getItem(STORE) || "null");
  if (j && j.pts && j.pts.length) {
    const { mode: m, ...p } = j as Trip & { mode: Mode };
    setTrip(p);
    if (MODES[m]) ui.mode = m;
    $("name").value = P.name || "";
    $("start").hidden = true;
  }
} catch (_) {}
pickMode(ui.mode);
ready.then(() => {
  addDrawn();
  refresh();
  fillSettings();
  if (P.pts.length) {
    P.legs.forEach((l) => l.st !== "ok" && solve(l));
    fit();
  }
});
if (!("OffscreenCanvas" in window) || !document.createElement("canvas").getContext("webgl2"))
  toast(t("Editor potřebuje novější prohlížeč s 3D grafikou. Otevřete ho v aktuálním Chrome nebo Edge."), {
    bad: true,
    ms: 20000,
  });
// for the tests and the browser console
export const tripEditor = {
  map,
  P,
  ui,
  film,
  setTrip,
  refresh,
  solve,
  showTab,
  buildPlan,
  camPoint,
  blocked,
  eyeOf,
  stopState,
  tagRect,
  settings: S_,
  place,
  overlay,
  settle,
  show,
  setSize,
  saveVideo,
  saveImage,
  ctx: ctxO,
};
declare global {
  interface Window {
    tripEditor: typeof tripEditor;
  }
}
window.tripEditor = tripEditor;
