import type { FilmSettings } from "../types.ts";
import * as maplibregl from "maplibre-gl";
import { sleep } from "../core/async.ts";
import { $, icon, toast } from "../core/dom.ts";
import { latOf, lngOf } from "../core/geo.ts";
import { clamp, ss } from "../core/math.ts";
import { timeText } from "../core/text.ts";
import { FL, VH, mpu } from "./camera.ts";
import { overlay } from "./overlay.ts";
import { Stopped, buildPlan } from "./plan.ts";
import { RouteLayer } from "./route-layer.ts";
import { filmStyle } from "./style.ts";
import { UserError, t as tr } from "../i18n.ts";
import { fillSettings } from "./settings.ts";
import { P, S_, film } from "../state.ts";

export function setSize(W: number, H: number) {
  film.W = W;
  film.H = H;
  const s = $("stage");
  s.style.width = W + "px";
  s.style.height = H + "px";
  const o = $("ov");
  o.width = W;
  o.height = H;
  if (film.map) film.map.resize();
  scale();
}
export function scale() {
  const v = $("view").getBoundingClientRect(),
    k = Math.min(v.width / film.W, v.height / film.H) || 1;
  $("stage").style.transform =
    `translate(${(v.width - film.W * k) / 2}px,${(v.height - film.H * k) / 2}px) scale(${k})`;
}
addEventListener("resize", scale);
async function openFilmMap(S: FilmSettings) {
  const key = [S.base, S.ex, S.border].join();
  if (film.map && film.key === key) return;
  film.key = key;
  if (film.map) {
    film.map.remove();
    film.map = null;
  }
  const style = await filmStyle(S),
    m = (film.map = new maplibregl.Map({
      container: "gl",
      style,
      center: [15, 50],
      zoom: 5,
      interactive: false,
      attributionControl: false,
      fadeDuration: 0,
      pixelRatio: 1,
      maxPitch: 85,
      maxZoom: 22,
      maxCanvasSize: [8192, 8192],
      canvasContextAttributes: { antialias: true, preserveDrawingBuffer: true, powerPreference: "high-performance" },
      maxTileCacheSize: 900,
      validateStyle: false,
      trackResize: false,
    }));
  m._elevateCameraIfInsideTerrain = () => ({});
  m.setCenterClampedToGround(false);
  m.on("error", () => {});
  film.layer = new RouteLayer();
  if (film.plan) film.layer.F = film.plan;
  await new Promise<unknown>((r) => m.once("style.load", r));
  m.addLayer(film.layer);
  film.op = 1;
  const e = m.getSource("esri");
  if (e) {
    m.setSourceTileLodParams(...film.lod, "esri");
    const f = e.calculateTileZoom;
    e.calculateTileZoom = (...a) => (film.op > 0 ? Math.max(f!(...a), 12.01) : 0);
  }
}
export function place(t: number) {
  // camera and route for time t, drawn at once
  const F = film.plan!,
    map = film.map!,
    layer = film.layer!,
    c = F.cam(t),
    lat = latOf(c.v),
    fpx = (FL * film.H) / VH,
    zoom = Math.log2(((fpx / c.D) * mpu(c.v)) / 512);
  layer.st = { c, t, km: F.kmAt(t) };
  const op = Math.round(ss(Math.log2((((FL * 0.5) / c.D) * mpu(c.v)) / 512), 10.5, 10.95) * 50) / 50;
  if (op !== film.op && map.getLayer("esri")) {
    film.op = op;
    map.setPaintProperty("esri", "raster-opacity", op);
  }
  map.jumpTo({ center: [lngOf(c.u), lat], zoom, bearing: c.b, pitch: c.p, elevation: c.el });
  map.redraw();
  return c;
}
/* ---------- player ---------- */
export const ctxO = $("ov").getContext("2d")!;
export function show(t: number) {
  film.t = clamp(t, 0, film.plan!.T);
  place(film.t);
  overlay(ctxO, film.t);
  $("seek").value = String((film.t / film.plan!.T) * 1000);
  $("time").textContent = `${timeText(film.t)} / ${timeText(film.plan!.T)}`;
}
export function setPlay(on: boolean) {
  film.play = on;
  $("play").innerHTML = icon(on ? "pause" : "play");
  $("play").setAttribute("aria-label", tr(on ? "Zastavit" : "Přehrát"));
  if (on) {
    if (film.t >= film.plan!.T - 0.05) film.t = 0;
    let l = performance.now();
    const f = (n: number) => {
      if (!film.play) return;
      const d = Math.min(0.1, (n - l) / 1000);
      l = n;
      show(film.t + d);
      if (film.t >= film.plan!.T) return setPlay(false);
      requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  }
}
let making = 0;
export const stopMaking = () => {
  making++;
};
// the film is being prepared: the picture, the buttons below and the option just changed say so
export function busy(text: string | null) {
  const on = text !== null;
  $("busy").hidden = !on;
  $("view").classList.toggle("busy", on);
  if (on) $("busy").querySelector("span")!.textContent = text;
  for (const id of ["mp4", "png"] as const) $(id).disabled = on;
  $("mp4").classList.toggle("work", on);
  $("mp4").querySelector("span")!.textContent = tr(on ? "Připravuji animaci…" : "Uložit video");
  $("play").disabled = $("seek").disabled = on && !film.plan;
  if (!on) document.querySelectorAll(".wait").forEach((e) => e.classList.remove("wait"));
}
// pieces of the map still on the way while the film plays or is moved by hand
setInterval(() => {
  const on =
    !$("film").hidden &&
    $("busy").hidden &&
    film.map &&
    !$("dlg").open &&
    $("render").hidden &&
    !film.map.areTilesLoaded();
  $("loading").classList.toggle("on", !!on && loadingSince > 0 && performance.now() - loadingSince > 500);
  loadingSince = on ? loadingSince || performance.now() : 0;
}, 250);
let loadingSince = 0;
export async function make(keep = false) {
  // plan the film again with the present settings
  const my = ++making,
    S = S_(),
    L = P.legs,
    k = L.reduce((a, l) => a + l.km, 0),
    foot = L.filter((l) => ["walk", "bike", "cable"].includes(l.mode)).reduce((a, l) => a + l.km, 0);
  if (S.alt === null) S.alt = foot > k * 0.5 && k < 200;
  if (S.prof === null) S.prof = foot > k * 0.5 && k < 200;
  const was = film.resume || film.play;
  film.resume = false;
  busy(tr("Připravuji mapu…"));
  if (film.plan) setPlay(false);
  try {
    for (let i = 0; L.some((l) => l.st === "wait"); i++) {
      busy(tr("Dohledávám cestu…"));
      if (i > 160) throw new UserError(tr("Cesta se pořád hledá. Zkuste to za chvíli."));
      await sleep(250);
      if (my !== making) return;
    }
    await document.fonts.ready;
    await new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r))); // the sign of work shows before the counting
    if (my !== making) return;
    const F = await buildPlan(P, S, busy, () => my === making);
    if (my !== making) return;
    const r = film.plan ? film.t / film.plan!.T : 0;
    film.plan = F;
    busy(tr("Načítám mapu…"));
    await openFilmMap(S);
    if (my !== making) return;
    film.layer!.data(F);
    film.stale = false;
    fillSettings();
    const t = keep ? r * F.T : 0;
    show(t);
    await settle(t, 12000);
    if (my !== making) return;
    show(t);
    busy(null);
    if (film.auto && (!keep || was)) setPlay(true);
  } catch (e) {
    if (my === making && !(e instanceof Stopped)) {
      busy(null);
      toast(
        e instanceof UserError ? e.message : tr("Mapu se nepodařilo načíst. Zkontrolujte internet a zkuste to znovu."),
        { bad: true, act: tr("Zkusit znovu"), fn: () => make(keep) },
      );
      console.error(e);
    }
  }
}
export const pulse = (() => {
  const w = new Worker(URL.createObjectURL(new Blob(["onmessage=e=>setTimeout(()=>postMessage(0),e.data)"])));
  const q: (() => void)[] = [];
  w.onmessage = () => q.shift()?.();
  return (ms: number) =>
    new Promise<void>((r) => {
      q.push(r);
      w.postMessage(ms);
    });
})(); // a clock that also runs in a hidden tab
export async function settle(t: number, max = 20000) {
  const m = film.map!,
    t0 = performance.now();
  for (let ok = 0; ok < 2;) {
    place(t);
    if (m.areTilesLoaded() && m.isStyleLoaded() !== false) ok++;
    else {
      ok = 0;
      do await pulse(6);
      while (!m.areTilesLoaded() && performance.now() - t0 < max);
    }
    if (performance.now() - t0 > max) return false;
  }
  return true;
}
