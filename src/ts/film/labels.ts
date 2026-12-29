import type { Breath, Camera, FilmCamera, Part, PlaceName, Plan, Rect, Spot, Stop, XY } from "../types.ts";
import { clamp, gauss, lerp, ss } from "../core/math.ts";
import { VH, VW, camPoint, eyeOf } from "./camera.ts";

/* ---------- where the labels sit ---------- */
type ScreenPoint = ReturnType<typeof camPoint>;
type Rod = [XY, XY]; // the line from a place to its label
const meas = document.createElement("canvas").getContext("2d")!;
export const textW = (s: string, w: number, z: number) => {
  meas.font = `${w} 100px "Open Sans"`;
  return (meas.measureText(s).width * z) / 100;
};
const hit = (a: Rect, b: Rect) =>
  Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
const OFF: XY[] = [
  [330, -215],
  [-330, -215],
  [0, -430],
  [360, 150],
  [-360, 150],
  [420, -20],
  [-420, -20],
  [520, -360],
  [-520, -360],
  [0, -600],
  [0, 300],
  [640, -150],
  [-640, -150],
  [600, 320],
  [-600, 320],
  [700, -520],
  [-700, -520],
];
export const tagW = (q: Stop) => textW(q.name, 700, 60) + 60 * (1.04 + 1.05),
  tagRect = (q: Stop, x: number, y: number, o: XY): Rect => {
    const w = q.w || (q.w = tagW(q)),
      X = x + o[0] + (o[0] ? Math.sign(o[0]) * Math.max(0, w / 2 - 54) : 0),
      Y = y + o[1];
    return [X - w / 2 - 16, Y - 68, X + w / 2 + 16, Y + 68];
  };
const crosses = (a: XY, b: XY, c: XY, d: XY) => {
  const o = (p: XY, q: XY, r: XY) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
};
const pinRect = (F: Plan, c: Camera, k: number): Rect => {
  const q = F.at(k),
    a = camPoint(c, q.u, q.v, q.z);
  return [a.x - 105, a.y - 240, a.x + 105, a.y + 14];
};
function routeDots(F: Plan, c: Camera, i0: number, i1: number, n: number) {
  const L: ScreenPoint[] = [];
  for (let i = i0; i <= i1; i += Math.max(1, Math.floor((i1 - i0) / n))) {
    const s = camPoint(c, F.U[i], F.V[i], F.Z[i]);
    if (s.d > 0 && s.x > -200 && s.x < VW + 200 && s.y > -200 && s.y < VH + 200) L.push(s);
  }
  return L;
}
// best side for a label: V = moments to look at, each with camera, pin, route dots, labels and their rods already placed
interface Moment {
  c: Camera;
  pin: Rect | null;
  dots: ScreenPoint[];
  tags: Rect[];
  rods: Rod[];
}
function bestSide(q: Stop, V: Moment[], keep?: XY) {
  let best = { e: Infinity, o: OFF[0] };
  OFF.forEach((o, j) => {
    let e = j * 2600 - (o === keep ? 16000 : 0);
    for (const s of V) {
      const a = camPoint(s.c, q.u, q.v, q.z);
      if (a.d <= 0 || a.x < 0 || a.x > VW || a.y < 0 || a.y > VH) continue;
      const r = tagRect(q, a.x, a.y, o),
        rod: Rod = [
          [a.x, a.y],
          [a.x + o[0], a.y + o[1]],
        ];
      e +=
        (Math.max(0, 40 - r[0]) + Math.max(0, r[2] - VW + 40) + Math.max(0, 40 - r[1]) + Math.max(0, r[3] - VH + 300)) *
        900;
      for (const b of s.tags) e += hit(r, b) * 6;
      if (s.pin) e += hit(r, s.pin) * 12;
      for (const p of s.dots) if (p.x > r[0] && p.x < r[2] && p.y > r[1] && p.y < r[3]) e += 3500;
      for (const k of s.rods) if (crosses(rod[0], rod[1], k[0], k[1])) e += 30000;
    }
    if (e < best.e) best = { e, o };
  });
  return best;
}
export async function layStops(F: Plan, breath: Breath) {
  const S = F.stops,
    all = F.S.view === "all",
    add = (q: Stop, V: Moment[], o: XY) => {
      for (const s of V) {
        const a = camPoint(s.c, q.u, q.v, q.z);
        if (a.d > 0) {
          s.tags.push(tagRect(q, a.x, a.y, o));
          s.rods.push([
            [a.x, a.y],
            [a.x + o[0], a.y + o[1]],
          ]);
        }
      }
    };
  let before = new Map<Stop, XY>();
  for (const r of F.parts) {
    const V: Moment[] = [0, 0.17, 0.34, 0.5, 0.67, 0.84, 1].map((f) => {
        const t = lerp(r.t0, r.t1 - 0.01, f),
          c = F.cam(t);
        return {
          c,
          pin: pinRect(F, c, F.kmAt(t)),
          dots: routeDots(F, c, all ? 0 : r.i0, r.i1, 220),
          tags: [],
          rods: [],
        };
      }),
      Q = [r.to, r.from].filter((q) => q !== null);
    if (all) Q.push(...S.filter((q) => q !== r.to && q !== r.from && q.t < r.t1).sort((a, b) => b.t - a.t));
    r.of = new Map();
    for (const q of Q) {
      const b = bestSide(q, V, before.get(q));
      r.of.set(q, b.o);
      add(q, V, b.o);
    }
    before = r.of;
    await breath();
  }
  for (const [key, c] of [
    ["o1", F.over],
    ["o2", F.over],
  ] as const) {
    const V: Moment[] = [
      {
        c,
        pin: key === "o2" ? pinRect(F, c, F.km) : null,
        dots: routeDots(F, c, 0, F.U.length - 1, 700),
        tags: [],
        rods: [],
      },
    ];
    for (const q of [...S].sort((a, b) => Number(b.first || b.last) - Number(a.first || a.last) || a.k - b.k)) {
      const b = bestSide(q, V),
        a = camPoint(c, q.u, q.v, q.z),
        R = tagRect(q, a.x, a.y, b.o);
      q[key] = b.o;
      q[`${key}v`] =
        q.first ||
        q.last ||
        (b.e < 30000 && !V[0].tags.some((r) => hit(R, r) > 0) && !(V[0].pin && hit(R, V[0].pin) > 0));
      if (q[`${key}v`]) add(q, V, b.o);
    }
  }
}
export function hidden(F: Plan, c: FilmCamera, q: Spot) {
  // is a mountain between the camera and the place?
  const e = eyeOf(c),
    h = c.o > 0.3 ? F.h : c.h;
  for (let j = 3; j < 20; j++) {
    const f = j / 20.5;
    if (lerp(e.z, q.z, f) + 0.012 * c.D < h(lerp(e.u, q.u, f), lerp(e.v, q.v, f))) return true;
  }
  return false;
}
export function stopState(F: Plan, q: Stop, t: number, c: FilmCamera): { a: number; of: XY } {
  // opacity and place of a stop label
  const S = F.S,
    o = c.o || 0,
    inI = t < F.t1,
    { i, x } = F.turnOver(t),
    r = F.parts[i],
    n = F.parts[i + 1],
    A = r.of.get(q) || (n && n.of.get(q)) || q.o2,
    B = (n && n.of.get(q)) || A,
    ov = inI ? q.o1 : q.o2,
    of = [0, 1].map((k) => lerp(lerp(A[k], B[k], x), ov[k], o)) as XY;
  let a;
  if (S.view === "all") a = ss(t, q.t - 1.5, q.t - 1);
  else {
    const on = (r?: Part) => (r && (r.from === q || r.to === q) ? 1 : 0);
    a = lerp(on(r), on(n), x) * ss(t, F.t1 - 1.7, F.t1 - 1.1);
    if (t > F.t2) a *= 1 - o;
  } // only where the present part starts and ends
  if (inI && S.intro)
    a = Math.max(
      a,
      q.first || q.last
        ? ss(t, 0.7, 1.3) * (q.last ? ss(o, 0.35, 0.8) : ss(o, 0, 0.3) || (S.view === "all" ? 1 : 0))
        : 0,
    );
  if (S.outro && t > F.t2) a = Math.max(q.o2v ? a : a * (1 - ss(o, 0.3, 0.7)), q.o2v ? ss(o, 0.3, 0.8) : 0);
  if (q.on) {
    const y = clamp(t / F.sdt, 0, q.on.length - 1),
      k = Math.floor(y);
    a *= lerp(q.on[k], q.on[Math.min(k + 1, q.on.length - 1)], y - k);
  }
  return { a, of };
}
const nearVisit = (q: Stop, t: number) => Math.min(...q.visits.map((v) => Math.abs(t - v.t)));
export async function calmStops(F: Plan, breath: Breath) {
  // labels never cover the vehicle or each other: the one of the place nearer in time stays
  const dt = 1 / 6,
    n = Math.ceil(F.T / dt) + 1;
  F.sdt = dt;
  const S = F.stops,
    seenAt = new Map<Stop, Float32Array>();
  S.forEach((q) => {
    q.on = null;
    q.vis = 1;
    seenAt.set(q, new Float32Array(n));
  });
  for (let i = 0; i < n; i++) {
    const t = i * dt,
      c = F.cam(t),
      R = t > F.t1 - 0.9 && c.o < 0.6 ? [pinRect(F, c, F.kmAt(t))] : [],
      C: [Stop, Rect][] = [];
    for (const q of S) {
      const s = stopState(F, q, t, c),
        a = camPoint(c, q.u, q.v, q.z);
      if (s.a < 0.03 || a.d < c.D * 0.12) {
        seenAt.get(q)![i] = 1;
        continue;
      }
      C.push([q, tagRect(q, a.x, a.y, s.of)]);
    }
    const ends = t > F.t2 && c.o > 0.3, // zooming out at the end: the names that stay go first
      rank = (q: Stop) => nearVisit(q, t) - q.vis * 2.5 - (ends && q.o2v ? 1e5 : 0);
    C.sort((a, b) => rank(a[0]) - rank(b[0]));
    for (const [q, r] of C) {
      const ok = c.o > 0.98 || !R.some((b) => hit(r, b) > 0);
      if (ok) R.push(r);
      seenAt.get(q)![i] = q.vis = ok ? 1 : 0;
    }
    await breath();
  }
  for (const q of S) {
    const seen = seenAt.get(q)!,
      v = seen.slice(); // off a moment earlier and on a moment later, so that the fade is over in time
    for (let i = 0; i < n; i++) if (!seen[i]) v.fill(0, Math.max(0, i - 3), i + 4);
    let a = -1;
    for (let i = 0; i <= n; i++) {
      const on = i < n && v[i] > 0;
      if (on && a < 0) a = i;
      if (!on && a >= 0) {
        if ((i - a) * dt < 1.2 && a > 0 && i < n) v.fill(0, a, i);
        a = -1;
      }
    }
    q.on = Float32Array.from(gauss(v, 1.1));
  }
}
export async function layNames(F: Plan, breath: Breath) {
  const Q = F.names,
    dt = 1 / 6,
    n = Math.ceil(F.T / dt) + 1;
  F.ndt = dt;
  if (!Q.length) return;
  Q.forEach((q) => {
    q.on = new Float32Array(n);
    q.w =
      q.kind === "water"
        ? textW(q.n, 600, 46)
        : textW(q.n, 600, q.kind === "peak" ? 44 : 50) + (q.sub ? textW(" " + q.sub, 400, 42) : 0);
    q.r = (x, y) =>
      q.kind === "water"
        ? [x - q.w / 2 - 12, y - 34, x + q.w / 2 + 12, y + 34]
        : [x - q.w / 2 - 14, y - 92, x + q.w / 2 + 14, y + 16];
    q.vis = 0;
  });
  const hud: Rect = [2700, 1700, VW, VH],
    prof: Rect = [100, 1700, 1750, VH],
    title: Rect = [100, 1560, 2500, VH];
  for (let i = 0; i < n; i++) {
    const t = i * dt,
      c = F.cam(t),
      B: Rect[] = [];
    const s = F.at(F.kmAt(t)),
      p = camPoint(c, s.u, s.v, s.z);
    B.push([p.x - 120, p.y - 250, p.x + 120, p.y + 20]);
    if (t > F.t1 - 0.6) B.push(hud);
    if (t > F.t1 - 0.6 && t < F.t2 + 1 && F.S.prof) B.push(prof);
    if (F.S.intro && t < F.t1) B.push(title);
    for (const q of F.stops) {
      const st = stopState(F, q, t, c),
        a = camPoint(c, q.u, q.v, q.z);
      if (st.a > 0.05 && a.d > 0) {
        B.push(tagRect(q, a.x, a.y, st.of));
        B.push([a.x - 30, a.y - 30, a.x + 30, a.y + 30]);
      }
    }
    const C: [PlaceName, Rect][] = [];
    for (const q of Q) {
      const a = camPoint(c, q.u, q.v, q.z);
      if (a.d < c.D * 0.25 || a.d > q.far * (q.vis ? 1.12 : 1)) continue;
      const r = q.r(a.x, a.y);
      if (r[0] < 30 || r[2] > VW - 30 || r[1] < 30 || r[3] > VH - 30) continue;
      C.push([q, r]);
    }
    C.sort((a, b) => a[0].pr - a[0].vis * 1.6 - (b[0].pr - b[0].vis * 1.6));
    let m = 0,
      vil = 0;
    const tops: XY[] = [];
    const now = new Set<PlaceName>();
    for (const [q, r] of C) {
      if (m >= 16) break;
      const peak = q.kind === "peak",
        x = (r[0] + r[2]) / 2;
      // enough to know where one is, not so many that they cover the land
      if (peak && (tops.length >= 8 || tops.some((p) => Math.hypot(p[0] - x, (p[1] - r[3]) * 1.6) < 420))) continue;
      if (q.pr >= 5.5 && !peak && vil >= 5) continue;
      const g = q.vis ? 0 : 34;
      if (B.some((b) => hit([r[0] - g, r[1] - g, r[2] + g, r[3] + g], b) > 0)) continue;
      if (hidden(F, c, q)) continue;
      B.push(r);
      now.add(q);
      m++;
      if (peak) tops.push([x, r[3]]);
      else if (q.pr >= 5.5) vil++;
    }
    for (const q of Q) {
      q.vis = now.has(q) ? 1 : 0;
      q.on[i] = q.vis;
    }
    await breath();
  }
  F.names = Q.filter((q) => {
    // no flashing: short appearances are left out, edges are soft
    const v = q.on;
    let a = -1,
      any = false;
    for (let i = 0; i <= n; i++) {
      const on = i < n && v[i] > 0;
      if (on && a < 0) a = i;
      if (!on && a >= 0) {
        if ((i - a) * dt < 1.3 && a > 0 && i < n) v.fill(0, a, i);
        else any = true;
        a = -1;
      }
    }
    if (!any) return false;
    const e = Float32Array.from(v);
    for (let i = 0; i < n; i++)
      if (v[i]) {
        if (i > 0 && !v[i - 1]) e[i] = 0;
        if (i < n - 1 && !v[i + 1]) e[i] = 0;
        if (i > 1 && !v[i - 2] && v[i - 1]) e[i] = 0.5;
        if (i < n - 2 && !v[i + 2] && v[i + 1]) e[i] = 0.5;
      }
    q.on = e;
    return true;
  });
}
