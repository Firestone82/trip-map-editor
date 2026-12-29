import type { LngLat } from "../types.ts";
import { RAD, clamp } from "./math.ts";

export const EARTH = 40075016.686; // metres around the equator
export const mx = (lng: number) => (lng + 180) / 360,
  my = (lat: number) => 0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2)) / (2 * Math.PI),
  lngOf = (x: number) => x * 360 - 180,
  latOf = (y: number) => (2 * Math.atan(Math.exp((0.5 - y) * 2 * Math.PI)) - Math.PI / 2) / RAD;
export const dist = (a: LngLat, b: LngLat) => {
  const p = ((b[1] - a[1]) * RAD) / 2,
    q = ((b[0] - a[0]) * RAD) / 2,
    h = Math.sin(p) ** 2 + Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.sin(q) ** 2;
  return 12742.0176 * Math.asin(Math.min(1, Math.sqrt(h)));
}; // km
export const lineKm = (g: LngLat[]) => {
  let d = 0;
  for (let i = 1; i < g.length; i++) d += dist(g[i - 1], g[i]);
  return d;
};
export function simplify(p: LngLat[], eps: number) {
  // Douglas-Peucker, eps in km
  if (p.length < 3) return p;
  const keep = new Uint8Array(p.length);
  keep[0] = keep[p.length - 1] = 1;
  const st: [number, number][] = [[0, p.length - 1]],
    kx = Math.cos(p[0][1] * RAD);
  while (st.length) {
    const [a, b] = st.pop()!;
    let m = 0,
      j = -1;
    const ax = p[a][0] * kx,
      ay = p[a][1],
      dx = p[b][0] * kx - ax,
      dy = p[b][1] - ay,
      l = dx * dx + dy * dy;
    for (let i = a + 1; i < b; i++) {
      const x = p[i][0] * kx - ax,
        y = p[i][1] - ay,
        t = l ? clamp((x * dx + y * dy) / l, 0, 1) : 0,
        e = Math.hypot(x - t * dx, y - t * dy) * 111;
      if (e > m) {
        m = e;
        j = i;
      }
    }
    if (m > eps) {
      keep[j] = 1;
      st.push([a, j], [j, b]);
    }
  }
  return p.filter((_, i) => keep[i]);
}
/** The closest place on a line: at the fraction t between the points i and i+1, d km away. */
export interface Nearest {
  i: number;
  t: number;
  ll: LngLat;
  d: number;
}
export function nearestOn(g: LngLat[], q: LngLat): Nearest {
  // closest place on a line
  const kx = Math.cos(q[1] * RAD);
  let best: Nearest = { i: 0, t: 0, ll: g[0], d: Infinity };
  for (let i = 0; i < g.length - 1; i++) {
    const ax = g[i][0] * kx,
      ay = g[i][1],
      bx = g[i + 1][0] * kx - ax,
      by = g[i + 1][1] - ay,
      l = bx * bx + by * by,
      t = l ? clamp(((q[0] * kx - ax) * bx + (q[1] - ay) * by) / l, 0, 1) : 0,
      ll: LngLat = [(ax + bx * t) / kx, ay + by * t],
      d = dist(ll, q);
    if (d < best.d) best = { i, t, ll, d };
  }
  return best;
}
