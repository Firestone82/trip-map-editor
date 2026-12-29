import type { Feature, FeatureCollection, GeoJsonProperties } from "geojson";
import type { GeoJSONSource, LayerSpecification, RasterSourceSpecification } from "maplibre-gl";
import type { LngLat } from "../types.ts";
import * as maplibregl from "maplibre-gl";
import { $ } from "../core/dom.ts";
import { colorOf } from "../core/transport.ts";
import { chosen } from "./trip.ts";
import { t } from "../i18n.ts";
import { Drawn } from "../services/drawn-map.ts";
import { P, ui } from "../state.ts";

/* ---------- map ---------- */
export const raster = (tiles: string, o: Partial<RasterSourceSpecification> = {}): RasterSourceSpecification => ({
    type: "raster",
    tiles: [tiles],
    tileSize: 256,
    maxzoom: 19,
    ...o,
  }),
  ARC = "https://server.arcgisonline.com/ArcGIS/rest/services/";
const OSM = '© <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a>';
export const map = new maplibregl.Map({
  container: "map",
  center: [15.4, 49.8],
  zoom: 6.6,
  maxZoom: 18.5,
  maxPitch: 0,
  dragRotate: false,
  pitchWithRotate: false,
  touchPitch: false,
  attributionControl: { compact: true },
  locale: { "NavigationControl.ZoomIn": t("Přiblížit"), "NavigationControl.ZoomOut": t("Oddálit") },
  style: {
    version: 8,
    sources: {
      topo: raster("https://a.tile.opentopomap.org/{z}/{x}/{y}.png", {
        maxzoom: 17,
        attribution: OSM + ', <a href="https://opentopomap.org" target="_blank">OpenTopoMap</a>',
      }),
      air: raster(ARC + "World_Imagery/MapServer/tile/{z}/{y}/{x}", {
        maxzoom: 18,
        attribution: "Esri, Maxar, Earthstar Geographics",
      }),
      airl: raster(ARC + "Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}", { maxzoom: 18 }),
      hike: raster("https://tile.waymarkedtrails.org/hiking/{z}/{x}/{y}.png", {
        maxzoom: 18,
        attribution: '<a href="https://waymarkedtrails.org" target="_blank">Waymarked Trails</a>',
      }),
      cyc: raster("https://tile.waymarkedtrails.org/cycling/{z}/{x}/{y}.png", { maxzoom: 18 }),
      trip: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
      ghost: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
    },
    layers: [
      { id: "bg", type: "background", paint: { "background-color": "#dfe6e8" } },
      ...["topo", "air", "airl", "hike", "cyc"].map((id): LayerSpecification => ({
        id,
        type: "raster",
        source: id,
        layout: { visibility: "none" },
        paint: id === "hike" || id === "cyc" ? { "raster-opacity": 0.75 } : {},
      })),
      {
        id: "sel",
        type: "line",
        source: "trip",
        filter: ["==", ["get", "sel"], 1],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#1c2a33", "line-width": 13 },
      },
      {
        id: "case",
        type: "line",
        source: "trip",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#fff", "line-width": 6.5 },
      },
      {
        id: "core",
        type: "line",
        source: "trip",
        filter: ["==", ["get", "st"], "ok"],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": ["get", "c"], "line-width": 3.5 },
      },
      {
        id: "wait",
        type: "line",
        source: "trip",
        filter: ["!=", ["get", "st"], "ok"],
        paint: { "line-color": ["get", "c"], "line-width": 3, "line-dasharray": [1.5, 1.5] },
      },
      {
        id: "ghost",
        type: "line",
        source: "ghost",
        paint: { "line-color": "#1c2a33", "line-width": 3, "line-dasharray": [2, 1.5] },
      },
    ],
  },
});
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-left");
map.doubleClickZoom.disable();
map.boxZoom.disable();
map.keyboard.disableRotation();
map.touchZoomRotate.disableRotation();
export const FC = (f: Feature[]): FeatureCollection => ({ type: "FeatureCollection", features: f }),
  LS = (g: LngLat[], p: GeoJsonProperties = {}): Feature => ({
    type: "Feature",
    properties: p,
    geometry: { type: "LineString", coordinates: g },
  });
export function drawTrip() {
  const s = map.getSource<GeoJSONSource>("trip"),
    [a, b] = chosen();
  if (s)
    s.setData(
      FC(
        P.legs.map((l, k) =>
          LS(l.g || [P.pts[k].ll, P.pts[k + 1].ll], {
            k,
            st: l.st,
            c: colorOf(l.mode, P.set),
            sel: k >= a && k < b ? 1 : 0,
          }),
        ),
      ),
    );
}
export function fit() {
  if (!P.pts.length) return;
  const b = new maplibregl.LngLatBounds();
  P.pts.forEach((q) => b.extend(q.ll));
  P.legs.forEach((l) => (l.g || []).forEach((c) => b.extend(c)));
  map.fitBounds(b, { padding: { top: 150, bottom: 70, left: 80, right: 120 }, maxZoom: 14, duration: 600 });
}
export function showBase() {
  for (const id of drawnIds) map.setLayoutProperty(id, "visibility", ui.base === "map" ? "visible" : "none");
  for (const id of ["topo", "air"]) map.setLayoutProperty(id, "visibility", id === ui.base ? "visible" : "none");
  map.setLayoutProperty("airl", "visibility", ui.base === "air" ? "visible" : "none");
  const t = $("trails").checked,
    h = ui.mode === "walk" || ui.mode === "cable";
  map.setLayoutProperty("hike", "visibility", t && h ? "visible" : "none");
  map.setLayoutProperty("cyc", "visibility", t && !h ? "visible" : "none");
  document
    .querySelectorAll<HTMLElement>("#bases button")
    .forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.b === ui.base)));
}
let drawnIds: string[] = [];
export const ready = new Promise<unknown>((r) => map.once("style.load", r));
export async function addDrawn() {
  // without this map the editor falls back to the topographic one
  try {
    const j = await Drawn.get();
    map.setGlyphs(j.glyphs);
    map.setSprite(j.sprite as string);
    for (const k in j.sources) map.addSource(k, j.sources[k]);
    const L = Drawn.layers(j, true);
    L.forEach((l) => map.addLayer(l, "topo"));
    drawnIds = L.filter((l) => (l.layout || {}).visibility !== "none").map((l) => l.id);
  } catch (_) {
    if (ui.base === "map") ui.base = "topo";
  }
  showBase();
}
