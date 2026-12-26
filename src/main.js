import { P, film, setTrip, ui } from "./state.js";
import { lang, locale, setLang, t, translatePage } from "./i18n.js";
import { $, MODES, colorOf, download, fileName, icon, toast } from "./core.js";
import {
  STORE,
  addDrawn,
  closePop,
  drawList,
  drawMarks,
  drawTrip,
  fit,
  gpxText,
  map,
  newLeg,
  newPt,
  openFile,
  ready,
  redoS,
  refresh,
  remember,
  showBase,
  solve,
  store,
  travel,
  undoS,
} from "./edit.js";
import { blocked, camPoint, eyeOf } from "./camera.js";
import { buildPlan, stopState, tagRect } from "./plan.js";
import {
  BASES,
  S_,
  busy,
  ctxO,
  make,
  overlay,
  place,
  saveImage,
  saveVideo,
  scale,
  setPlay,
  setSize,
  settle,
  show,
  stopMaking,
} from "./film.js";

translatePage(document.body);
/* ---------- putting it together ---------- */
document
  .querySelectorAll("[data-i]")
  .forEach((b) => (b.innerHTML = icon(b.dataset.i) + (b.textContent ? `<span>${b.textContent}</span>` : "")));
$("play").innerHTML = icon("play");
$("modes").innerHTML = Object.entries(MODES)
  .map(
    ([k, m]) => `<button data-m="${k}" style="--c:${colorOf(k, P.set)}">${icon(m.ic)}<span>${t(m.n)}</span></button>`,
  )
  .join("");
const pickMode = (m) => {
  ui.mode = m;
  document.querySelectorAll("#modes button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.m === m));
  if ($("trails").checked) showBase();
  store();
};
$("modes").onclick = (e) => {
  const b = e.target.closest("button");
  if (b) pickMode(b.dataset.m);
};
$("bases").onclick = (e) => {
  const b = e.target.closest("button");
  if (b) {
    ui.base = b.dataset.b;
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
  if (!(e.ctrlKey || e.metaKey) || /INPUT|SELECT/.test(e.target.tagName) || !$("film").hidden) return;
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
$("file").onchange = (e) => {
  const f = e.target.files[0];
  e.target.value = "";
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
  const f = e.dataTransfer.files[0];
  if (f && $("render").hidden) openFile(f);
});

$("s1").onclick = () => {
  $("start").hidden = true;
  toast(t("Klikněte na místo, kde cesta začíná."));
};
$("s3").onclick = () => {
  remember();
  const q = (n, ll, ic, stop = true) => newPt(ll, { name: n, ic, stop });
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
    legs: ["train", "walk", "walk", "bike"].map((m) => newLeg(m)),
  });
  $("name").value = P.name;
  $("start").hidden = true;
  refresh();
  P.legs.forEach(solve);
  fit();
};
/* tabs */
function showTab(w) {
  const f = w === "film";
  $("tabTrip").setAttribute("aria-selected", !f);
  $("tabFilm").setAttribute("aria-selected", f);
  $("paneTrip").hidden = f;
  $("paneFilm").hidden = !f;
  $("go").hidden = f;
  $("footFilm").hidden = !f;
  $("film").hidden = !f;
  $("tools").hidden = f;
  if (!f) {
    stopMaking();
    busy(null);
    clearTimeout(setT);
    if (film.plan) setPlay(false);
    map.resize();
    return;
  }
  closePop();
  scale();
  if (film.stale || !film.plan) make();
}
$("tabTrip").onclick = () => showTab("trip");
$("tabFilm").onclick = $("go").onclick = () => showTab("film");
/* settings */
$("sBase").innerHTML = Object.entries(BASES)
  .map(([k, b]) => `<option value="${k}">${t(b.n)}</option>`)
  .join("");
const OUT = {
  len: (v) => `${Math.round(v)} s`,
  dist: (v) => t(+v === 0 ? "běžná" : +v < 0 ? "blíž" : "dál"),
  pitch: (v) => `${v}°`,
  ex: (v) => `${(+v).toLocaleString(locale, { minimumFractionDigits: 1 })}×`,
  wait: (v) => `${(+v).toLocaleString(locale)} s`,
  line: (v) => `${Math.round(v * 100)} %`,
};
function fillSettings() {
  const S = { ...S_() };
  if (film.plan) {
    S.alt = film.plan.S.alt;
    S.prof = film.plan.S.prof;
    if (!S.len) S.len = film.plan.autoLen;
  }
  document.querySelectorAll("[data-s]").forEach((e) => {
    const v = S[e.dataset.s];
    if (e.type === "checkbox") e.checked = !!v;
    else if (document.activeElement !== e || e.type === "range") e.value = v;
    if (e.type === "range") e.nextElementSibling.textContent = OUT[e.dataset.s](v);
  });
  document
    .querySelectorAll("[data-seg]")
    .forEach((g) =>
      g
        .querySelectorAll("button")
        .forEach((b) => b.setAttribute("aria-pressed", String(S[g.dataset.seg]) === b.dataset.v)),
    );
  $("rowBear").hidden = S.cam === "chase";
  const free = S.bear === "auto";
  $("camNote").textContent = {
    still: t("Každý úsek je vidět celý v jednom záběru."),
    follow: free ? t("Jede s trasou, a když ji kryje hora, otočí se.") : t("Jede s trasou, krátké úseky zblízka."),
    chase: t("Letí nízko za vozidlem a zatáčí s ním."),
  }[S.cam];
  $("viewNote").textContent = t(
    {
      all: "Ujetá trasa zůstává na mapě.",
      focus: "Předchozí úsek slabě, starší jsou skryté.",
      part: "Jen úsek, který se právě jede.",
    }[S.view],
  );
  const L = [...new Set(P.legs.map((l) => l.mode))],
    c = $("cols");
  c.innerHTML = L.map(
    (m) =>
      `<label><input type="color" data-m="${m}" value="${colorOf(m, S)}">${icon(MODES[m].ic)}<span>${t(MODES[m].n)}</span></label>`,
  ).join("");
  c.querySelectorAll("input").forEach(
    (i) => (i.onchange = () => change("col", { ...(P.set.col || {}), [i.dataset.m]: i.value })),
  );
  $("colReset").hidden = !P.set.col;
}
let setT = 0;
function change(k, v, from) {
  P.set = { ...P.set, [k]: v };
  store();
  fillSettings();
  if (k === "col") refreshColors();
  if (k === "res" || k === "fps") return;
  if (["title", "sub", "km", "alt", "prof", "credit", "ahead", "line"].includes(k) && film.plan && !film.stale) {
    film.plan.S[k] = v;
    if (!film.play) show(film.t);
    return;
  }
  // the film is made again; until then the option, the picture and the button below show that it is on the way
  film.stale = true;
  if ($("film").hidden) return;
  if (from) from.classList.add("wait");
  film.resume = film.resume || film.play;
  setPlay(false);
  stopMaking();
  busy(t("Připravuji animaci…"));
  clearTimeout(setT);
  setT = setTimeout(() => make(true), from && from.querySelector("input[type=range]") ? 350 : 0);
}
document.querySelectorAll("[data-s]").forEach((e) => {
  e.addEventListener(e.type === "checkbox" || e.tagName === "SELECT" ? "change" : "input", () =>
    change(
      e.dataset.s,
      e.type === "checkbox" ? e.checked : e.type === "range" ? +e.value : e.value,
      e.closest(".sl, .ck, .f"),
    ),
  );
});
document.querySelectorAll("[data-seg]").forEach(
  (g) =>
    (g.onclick = (e) => {
      const b = e.target.closest("button");
      if (b && b.getAttribute("aria-pressed") !== "true") change(g.dataset.seg, b.dataset.v, g);
    }),
);
$("colReset").onclick = () => change("col", null);
const refreshColors = () => {
  document.querySelectorAll("#modes button").forEach((b) => b.style.setProperty("--c", colorOf(b.dataset.m, P.set)));
  drawTrip();
  drawList();
  drawMarks();
};
document.querySelectorAll("#lang button").forEach((b) => {
  b.setAttribute("aria-pressed", b.dataset.l === lang);
  b.onclick = () => b.dataset.l !== lang && setLang(b.dataset.l);
});
$("play").onclick = () => film.plan && setPlay(!film.play);
$("seek").oninput = (e) => {
  if (!film.plan) return;
  setPlay(false);
  show((e.target.value / 1000) * film.plan.T);
};
$("mp4").onclick = () => film.plan && $("busy").hidden && saveVideo();
$("png").onclick = () => film.plan && $("busy").hidden && saveImage();
addEventListener("beforeunload", (e) => {
  if (!$("render").hidden || ($("dlg").open && !$("dlg").querySelector("progress").hidden)) e.preventDefault();
});
setSize(1920, 1080);
fillSettings();
/* the last trip comes back after closing the window */
try {
  const j = JSON.parse(localStorage.getItem(STORE) || "null");
  if (j && j.pts && j.pts.length) {
    const { mode: m, ...p } = j;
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
window.tripEditor = {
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
  setSize,
  saveVideo,
  saveImage,
  ctx: ctxO,
}; // for the tests and the browser console

export { fillSettings, showTab };
