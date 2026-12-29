import type {
  LayerSpecification,
  RasterDEMSourceSpecification,
  RasterSourceSpecification,
  StyleSpecification,
} from "maplibre-gl";
import type { FilmSettings } from "../types.ts";
import { ARC, raster } from "../editor/map.ts";
import { t as tr } from "../i18n.ts";
import { Drawn } from "../services/drawn-map.ts";

/* ---------- drawing the film: 3D map, route, labels; player and export ---------- */
interface Background {
  n: string;
  /** layers from the bottom */
  l: string[];
  /** credits */
  c: string;
}
export const BASES: Record<string, Background> = {
  esri: { n: "Letecká, celý svět", l: ["esriL", "esri"], c: "Esri, Maxar, Earthstar Geographics" },
  cuzk: { n: "Letecká, Česko nejostřeji", l: ["esriL", "esri", "cuzk"], c: "ČÚZK · Esri, Maxar" },
  at: { n: "Letecká, Rakousko nejostřeji", l: ["esriL", "esri", "at"], c: "basemap.at · Esri, Maxar" },
  s2: {
    n: "Satelitní bez mraků, pro velké vzdálenosti",
    l: ["s2"],
    c: "Sentinel-2 cloudless, s2maps.eu, EOX (Copernicus 2016)",
  },
  draw: { n: "Kreslená mapa", l: [], c: "OpenFreeMap" },
};
export const EXTRA = `© OpenStreetMap · ${tr("výšky")} Mapzen/AWS`;

// the aerial map has two sets of pictures with different colours: far (up to zoom 11) and near; the near one fades in with the camera distance
export async function filmStyle(S: FilmSettings): Promise<StyleSpecification> {
  const B = BASES[S.base] || BASES.esri,
    src: Record<string, RasterSourceSpecification> = {
      esriL: raster(ARC + "World_Imagery/MapServer/tile/{z}/{y}/{x}", { maxzoom: 11 }),
      esri: raster(ARC + "World_Imagery/MapServer/tile/{z}/{y}/{x}", { minzoom: 12, maxzoom: 18 }),
      cuzk: raster("https://ags.cuzk.gov.cz/arcgis1/rest/services/ORTOFOTO_WM/MapServer/tile/{z}/{y}/{x}", {
        minzoom: 9,
        maxzoom: 20,
        bounds: [12.05, 48.5, 18.9, 51.1],
      }),
      at: raster("https://mapsneu.wien.gv.at/basemap/bmaporthofoto30cm/normal/google3857/{z}/{y}/{x}.jpeg", {
        minzoom: 9,
        maxzoom: 19,
        bounds: [9.5, 46.35, 17.2, 49.05],
      }),
      s2: raster("https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg", { maxzoom: 14 }),
    },
    U: StyleSpecification["sources"] = {};
  B.l.forEach((k) => (U[k] = src[k]));
  const dem: RasterDEMSourceSpecification = {
      type: "raster-dem",
      tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"],
      encoding: "terrarium",
      tileSize: 256,
      maxzoom: 13,
    },
    air = S.base !== "draw",
    dj = air ? null : await Drawn.get(),
    drawn = dj ? Drawn.layers(dj, false) : [];
  if (dj) Object.assign(U, dj.sources);
  const border: LayerSpecification[] = S.border
    ? [
        {
          id: "border0",
          type: "line",
          source: "omt",
          "source-layer": "boundary",
          filter: ["all", ["==", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1]],
          paint: { "line-color": "#10202a", "line-opacity": 0.55, "line-width": 5 },
        },
        {
          id: "border",
          type: "line",
          source: "omt",
          "source-layer": "boundary",
          filter: ["all", ["==", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1]],
          paint: { "line-color": "#ffffff", "line-width": 2.6, "line-dasharray": [4, 2.5] },
        },
      ]
    : [];
  return {
    version: 8,
    ...(dj ? { glyphs: dj.glyphs, sprite: dj.sprite } : {}),
    sources: { ...U, dem, shade: { ...dem }, omt: { type: "vector", url: "https://tiles.openfreemap.org/planet" } },
    terrain: { source: "dem", exaggeration: +S.ex },
    sky: {
      "sky-color": "#5f9bd3",
      "horizon-color": "#dfeaf2",
      "fog-color": "#d3e0e9",
      "sky-horizon-blend": 0.7,
      "horizon-fog-blend": 0.7,
      "fog-ground-blend": 0.82,
      "atmosphere-blend": 0,
    },
    layers: [
      { id: "bg", type: "background", paint: { "background-color": air ? "#53684f" : "#e9e6df" } },
      ...drawn,
      ...B.l.map((k): LayerSpecification => ({
        id: k,
        type: "raster",
        source: k,
        paint: {
          "raster-fade-duration": 0,
          "raster-resampling": "linear",
          ...(k === "esri" ? { "raster-opacity-transition": { duration: 0, delay: 0 } } : {}),
          ...(k === "s2"
            ? { "raster-brightness-min": 0.09, "raster-contrast": 0.12, "raster-saturation": 0.1 }
            : { "raster-saturation": 0.06, "raster-brightness-min": 0.05 }),
        },
      })),
      {
        id: "shade",
        type: "hillshade",
        source: "shade",
        paint: {
          "hillshade-exaggeration": air ? 0.22 : 0.42,
          "hillshade-shadow-color": "#0f1c26",
          "hillshade-highlight-color": "#ffffff",
          "hillshade-accent-color": "#24343d",
          "hillshade-illumination-anchor": "map",
        },
      },
      ...border,
    ],
  };
}
