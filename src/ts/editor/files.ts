import type { Geometry } from "geojson";
import type { Leg, LngLat, Trip } from "../types.ts";
import { $, ask, toast } from "../core/dom.ts";
import { dist, lineKm, nearestOn, simplify } from "../core/geo.ts";
import { esc } from "../core/text.ts";
import { refresh } from "./edit.ts";
import { fit } from "./map.ts";
import { newLeg, newPt, remember, setGeom, solve } from "./trip.ts";
import { UserError, t } from "../i18n.ts";
import { showTab } from "../film/settings.ts";
import { Router } from "../services/router.ts";
import { P, setTrip, ui } from "../state.ts";

/* ---------- files ---------- */
/** A feature, or a bare geometry. */
interface GeoJsonPart {
  geometry?: Geometry;
  properties?: { name?: string } | null;
}
interface Waypoint {
  n: string;
  ll: LngLat;
}
type OpenedTrip = Pick<Trip, "name" | "pts" | "legs"> & Partial<Trip>;
function fromTrack(tracks: number[][][], wpts: Waypoint[], name: string): OpenedTrip {
  // recorded lines + named places -> trip
  const g: LngLat[] = [];
  tracks.forEach((t) =>
    t.forEach((c) => {
      const l = g[g.length - 1];
      if (!l || dist(l, c as LngLat) > 0.0005) g.push([+c[0].toFixed(6), +c[1].toFixed(6)]);
    }),
  );
  if (g.length < 2) throw new UserError(t("V souboru není žádná trasa."));
  const s = simplify(g, 0.003),
    W = wpts
      .map((w) => ({ ...w, at: nearestOn(s, w.ll) }))
      .filter((w) => w.at.d < 0.4)
      .sort((a, b) => a.at.i + a.at.t - b.at.i - b.at.t),
    pts = [newPt(s[0], { stop: true })],
    legs: Leg[] = [];
  let i0 = 0,
    start = s[0];
  const L = lineKm(s),
    near = (a: LngLat, b: LngLat) => dist(a, b) < Math.min(0.25, L * 0.02);
  for (const w of W) {
    if (near(w.at.ll, s[0]) && !pts[0].name) {
      pts[0].name = w.n;
      continue;
    }
    if (near(w.at.ll, s[s.length - 1])) continue;
    const q = newPt(w.at.ll, { stop: true, name: w.n }),
      l = newLeg(ui.mode, { track: true });
    setGeom(l, [start, ...s.slice(i0 + 1, w.at.i + 1), q.ll]);
    legs.push(l);
    pts.push(q);
    start = q.ll;
    i0 = w.at.i;
  }
  const l = newLeg(ui.mode, { track: true }),
    e = newPt(s[s.length - 1], { stop: true }),
    we = wpts
      .slice()
      .reverse()
      .find((w) => near(w.ll, e.ll));
  if (we && we.n !== pts[0].name) e.name = we.n;
  setGeom(l, [start, ...s.slice(i0 + 1)]);
  legs.push(l);
  pts.push(e);
  return { name: name || "", pts, legs };
}
function parseFile(txt: string): OpenedTrip {
  if (/^\s*[{[]/.test(txt)) {
    const j = JSON.parse(txt);
    if (j.pts && j.legs) return j;
    const T: number[][][] = [],
      W: Waypoint[] = [],
      F: GeoJsonPart[] = j.features || [j];
    F.forEach((f) => {
      const g = f.geometry || (f as Geometry),
        n = (f.properties || {}).name || "";
      if (g.type === "LineString") T.push(g.coordinates);
      if (g.type === "MultiLineString") T.push(...g.coordinates);
      if (g.type === "Point") W.push({ n, ll: g.coordinates as LngLat });
    });
    return fromTrack(T, W, "");
  }
  const x = new DOMParser().parseFromString(txt, "text/xml");
  if (x.querySelector("parsererror")) throw new UserError(t("Soubor se nedá přečíst."));
  const A = (s: string) => [...x.getElementsByTagNameNS("*", s)],
    nm = (e: Element) => {
      const n = [...e.children].find((c) => c.localName === "name");
      return n ? n.textContent.trim() : "";
    },
    ll = (e: Element): LngLat => [Number(e.getAttribute("lon")), Number(e.getAttribute("lat"))];
  if (A("gpx").length) {
    let T = A("trkseg")
      .map((s) => [...s.children].filter((c) => c.localName === "trkpt").map(ll))
      .filter((t) => t.length > 1);
    if (!T.length) T = A("rte").map((r) => [...r.children].filter((c) => c.localName === "rtept").map(ll));
    return fromTrack(
      T,
      A("wpt").map((w) => ({ n: nm(w), ll: ll(w) })),
      (A("trk").map(nm)[0] || "").replace(/\.gpx$/i, ""),
    );
  }
  const cs = (e: Element) =>
      e.textContent
        .trim()
        .split(/\s+/)
        .map((s) => s.split(",").slice(0, 2).map(Number)),
    T: number[][][] = [],
    W: Waypoint[] = [];
  A("Placemark").forEach((p) => {
    const c = [...p.getElementsByTagNameNS("*", "coordinates")];
    c.forEach((e) => {
      const g = cs(e);
      g.length > 1 ? T.push(g) : W.push({ n: nm(p), ll: g[0] as LngLat });
    });
  });
  return fromTrack(T, W, "");
}
export async function openFile(f: File) {
  try {
    const j = parseFile(await f.text());
    let add = false;
    if (
      P.pts.length &&
      !(await (async () => {
        const r = await ask(t("Otevřít novou trasu?"), t("V mapě už jedna cesta je."), [
          ["add", t("Připojit na konec")],
          ["new", t("Nahradit")],
        ]);
        add = r === "add";
        return r;
      })())
    )
      return;
    remember();
    if (add) {
      const l = newLeg(ui.mode),
        a = P.pts.length;
      P.pts.push(...j.pts);
      if (dist(P.pts[a - 1].ll, P.pts[a].ll) < 0.05) {
        P.pts.splice(a, 1);
        P.legs.push(...j.legs);
        P.legs[a - 1] && P.legs[a - 1].track && solve(P.legs[a - 1]);
      } else {
        P.legs.push(l, ...j.legs);
        solve(l);
      }
    } else {
      setTrip({ name: j.name || f.name.replace(/\.[^.]+$/, ""), pts: j.pts, legs: j.legs, set: j.set || P.set });
      ui.sel = null;
      $("name").value = P.name;
    }
    $("start").hidden = true;
    showTab("trip");
    refresh();
    P.legs.forEach((l) => l.st === "wait" && !Router.busy && solve(l));
    fit();
  } catch (e) {
    toast(`${f.name}: ${e instanceof UserError ? e.message : t("Soubor se nedá přečíst.")}`, { bad: true });
  }
}
export function gpxText() {
  const n = (v: LngLat) => v.map((c) => c.toFixed(6)),
    nm = esc(P.name || t("Trasa"));
  const g: LngLat[] = [];
  P.legs.forEach((l, i) => g.push(...(i ? l.g!.slice(1) : l.g!)));
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Mapa a trasa" xmlns="http://www.topografix.com/GPX/1/1">\n${P.pts
    .filter((q) => q.name)
    .map((q) => {
      const [a, b] = n(q.ll);
      return `<wpt lat="${b}" lon="${a}"><name>${esc(q.name)}</name></wpt>`;
    })
    .join("\n")}\n<trk><name>${nm}</name><trkseg>\n${g
    .map((c) => {
      const [a, b] = n(c);
      return `<trkpt lat="${b}" lon="${a}"/>`;
    })
    .join("\n")}\n</trkseg></trk>\n</gpx>\n`;
}
