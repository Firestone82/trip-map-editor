import type { Leg, LegState, LngLat, Mode, Point } from "../types.ts";
import { $, toast } from "../core/dom.ts";
import { dist, lineKm, nearestOn } from "../core/geo.ts";
import { uid } from "../core/text.ts";
import { MODES } from "../core/transport.ts";
import { closePop, refresh } from "./edit.ts";
import { drawTrip } from "./map.ts";
import { t } from "../i18n.ts";
import { Router } from "../services/router.ts";
import { P, setTrip, ui } from "../state.ts";

/* ---------- editing the trip ---------- */
export const STORE = "mapa-a-trasa-1";
export const undoS: string[] = [];
export let redoS: string[] = [];
export const newLeg = (mode: Mode, o: Partial<Leg> = {}): Leg => ({
  id: uid(),
  mode,
  g: null,
  st: "wait",
  km: 0,
  ...o,
});
export const newPt = (ll: LngLat, o: Partial<Point> = {}): Point => ({
  id: uid(),
  ll: [+ll[0].toFixed(6), +ll[1].toFixed(6)],
  stop: false,
  name: "",
  ic: "location-dot",
  pause: null,
  ...o,
});
const routed = (l: Leg) => !l.free && !l.track && (MODES[l.mode].osrm || MODES[l.mode].brouter);
export const setGeom = (l: Leg, g: LngLat[], st: LegState = "ok") => {
  l.g = g;
  l.km = lineKm(g);
  l.st = st;
};

export function remember() {
  $("toast").hidden = true;
  undoS.push(JSON.stringify(P));
  if (undoS.length > 100) undoS.shift();
  redoS = [];
}
export function travel(from: string[], to: string[]) {
  if (!from.length) return;
  $("toast").hidden = true;
  to.push(JSON.stringify(P));
  const set = P.set;
  setTrip({ ...JSON.parse(from.pop()!), set });
  ui.sel = null;
  closePop();
  $("name").value = P.name;
  refresh();
  P.legs.forEach((l) => l.st === "wait" && solve(l));
}
export function store() {
  try {
    localStorage.setItem(STORE, JSON.stringify({ ...P, mode: ui.mode }));
  } catch (_) {}
}

function bend(g: LngLat[], atEnd: boolean, ll: LngLat) {
  // move one end of a drawn or recorded line, the rest follows like a rubber band
  const q = atEnd ? g.slice().reverse() : g,
    d = [0];
  for (let i = 1; i < q.length; i++) d.push(d[i - 1] + dist(q[i - 1], q[i]));
  const L = Math.min(d[d.length - 1], 1) || 1,
    a = ll[0] - q[0][0],
    b = ll[1] - q[0][1],
    o = q.map((c, i): LngLat => {
      const w = Math.max(0, 1 - d[i] / L);
      return [c[0] + a * w, c[1] + b * w];
    });
  return atEnd ? o.reverse() : o;
}
export async function solve(l: Leg) {
  // find the way for one leg
  const at = () => P.legs.findIndex((x) => x.id === l.id);
  let k = at();
  if (k < 0) return;
  const A = P.pts[k],
    B = P.pts[k + 1];
  if (l.track && l.g) {
    if (dist(l.g[0], A.ll) > 0.001) l.g = bend(l.g, false, A.ll);
    if (dist(l.g[l.g.length - 1], B.ll) > 0.001) l.g = bend(l.g, true, B.ll);
    setGeom(l, l.g);
    return drawTrip();
  }
  if (!routed(l)) {
    setGeom(l, [A.ll, B.ll]);
    return refresh();
  }
  const tok = (l.tok = uid());
  l.st = "wait";
  l.g = [A.ll, B.ll];
  l.km = dist(A.ll, B.ll);
  drawTrip();
  try {
    const g = (await Router.route(l.mode, A.ll, B.ll)).map((c): LngLat => [+c[0].toFixed(6), +c[1].toFixed(6)]);
    l = P.legs[(k = at())];
    if (!l || l.tok !== tok) return;
    const a = P.pts[k],
      b = P.pts[k + 1],
      da = dist(a.ll, g[0]),
      db = dist(b.ll, g[g.length - 1]),
      D = dist(a.ll, b.ll);
    if (Math.max(da, db) > 2 && Math.max(da, db) > D * 0.25) throw new Error("too far from a way");
    const fixed = (j: number) => {
      const n = P.legs[j];
      return n && n.st === "ok";
    }; // a neighbour already ends in this point: keep it there
    if (da < 0.15 && !fixed(k - 1)) a.ll = g[0];
    else if (da > 0.004) g.unshift(a.ll);
    if (db < 0.15 && !fixed(k + 1)) b.ll = g[g.length - 1];
    else if (db > 0.004) g.push(b.ll);
    setGeom(l, g);
  } catch (e) {
    l = P.legs[(k = at())];
    if (!l || l.tok !== tok) return;
    setGeom(l, [P.pts[k].ll, P.pts[k + 1].ll], "fail");
    toast(
      navigator.onLine === false
        ? t("Bez internetu cestu nenajdu. Úsek je zatím rovně.")
        : t("{m}: cestu se tu nepodařilo najít, úsek je zatím rovně.", { m: t(MODES[l.mode].n) }),
      { bad: true, act: t("Zkusit znovu"), fn: () => P.legs.filter((x) => x.st === "fail").forEach(solve) },
    );
  }
  refresh();
}
export function addPoint(ll: LngLat, o: Partial<Point> = {}, free = false) {
  remember();
  const q = newPt(ll, o);
  if (!P.pts.length) q.stop = true;
  P.pts.push(q);
  $("start").hidden = true;
  if (P.pts.length > 1) {
    const l = newLeg(ui.mode, { free });
    P.legs.push(l);
    refresh();
    solve(l);
  } else refresh();
  return P.pts.length - 1;
}
export function insertAt(k: number, ll: LngLat, o: Partial<Point> = {}) {
  // new point on leg k, the way stays as it is
  remember();
  const l = P.legs[k],
    g0 = l.g!,
    n = nearestOn(g0, ll),
    q = newPt(n.ll, o),
    a = [...g0.slice(0, n.i + 1), q.ll],
    b = [q.ll, ...g0.slice(n.i + 1)];
  const mk = (g: LngLat[]) => {
    const x = newLeg(l.mode, { free: l.free, track: l.track });
    setGeom(x, g);
    return x;
  };
  P.pts.splice(k + 1, 0, q);
  P.legs.splice(k, 1, mk(a), mk(b));
  refresh();
  return k + 1;
}
export function movePoint(i: number, ll: LngLat) {
  P.pts[i].ll = [+ll[0].toFixed(6), +ll[1].toFixed(6)];
  const L = [P.legs[i - 1], P.legs[i]].filter(Boolean);
  L.forEach((l) => {
    if (!l.track) l.st = "wait";
  });
  L.forEach(solve);
  refresh();
}
export function removePoint(i: number) {
  remember();
  closePop();
  const q = P.pts[i],
    a = P.legs[i - 1],
    b = P.legs[i];
  P.pts.splice(i, 1);
  if (a && b) {
    const keep = a.st === "ok" && b.st === "ok" && a.mode === b.mode && (q.stop || a.track || b.track),
      l = newLeg(a.mode, { free: a.free && b.free, track: keep && (a.track || b.track) });
    P.legs.splice(i - 1, 2, l);
    if (keep) setGeom(l, [...a.g!, ...b.g!.slice(1)]);
    refresh();
    if (!keep) solve(l);
  } else {
    P.legs.splice(a ? i - 1 : 0, 1);
    if (i === 0 && P.pts[0]) P.pts[0].stop = true;
    refresh();
  }
}
export function sections() {
  // points worth a line in the list and the legs between them
  const L: number[] = [],
    n = P.pts.length;
  for (let i = 0; i < n; i++) {
    const a = P.legs[i - 1],
      b = P.legs[i];
    if (i === 0 || i === n - 1 || P.pts[i].stop || (a && b && a.mode !== b.mode)) L.push(i);
  }
  return L;
}
export function setMode(i: number, j: number, m: Mode) {
  remember();
  for (let k = i; k < j; k++) {
    const l = P.legs[k];
    l.mode = m;
    if (!l.track) {
      l.free = false;
      l.st = "wait";
    }
  }
  const T = P.legs.slice(i, j).filter((l) => !l.track);
  T.forEach(solve);
  refresh();
}
/* the chosen part: marked on the map and in the list */
export function chosen(): [number, number] {
  const S = sections(),
    s = S.findIndex((i) => P.pts[i].id === ui.sel);
  return s < 0 || s >= S.length - 1 ? [-1, -1] : [S[s], S[s + 1]];
}
export function partOf(k: number) {
  const S = sections();
  let s = 0;
  while (s < S.length - 2 && S[s + 1] <= k) s++;
  return [S[s], S[s + 1]];
} // from and to point of the part that holds leg k
