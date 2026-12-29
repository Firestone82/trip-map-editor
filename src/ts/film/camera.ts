import type { Breath, Camera, CameraPath, Height, Part, Plan, Spot, XY } from "../types.ts";
import { EARTH, latOf } from "../core/geo.ts";
import { RAD, clamp, lerp, ss } from "../core/math.ts";
import { Dem } from "../services/terrain.ts";

/* ---------- camera: how far it is, where it looks and which way it turns ---------- */
export const FOV = 36.87 * RAD,
  VW = 3840,
  VH = 2160,
  FL = (0.5 * VH) / Math.tan(FOV / 2); // all drawing sizes are in 4K units
// The camera keeps so far that the vehicle needs this many seconds to go as far as the camera is from it. A travelling
// camera moves the whole picture, and ground that runs too fast looks blurred.
const PACE = 7.5;
export const mpu = (v: number) => EARTH * Math.cos(latOf(v) * RAD); // metres per map unit at map height v
export function camPoint(c: Camera, u: number, v: number, z: number) {
  // -> screen x,y (4K units) and depth in metres
  const k = mpu(c.v),
    dx = (u - c.u) * k,
    dy = (c.v - v) * k,
    dz = z - c.el,
    cb = Math.cos(c.b * RAD),
    sb = Math.sin(c.b * RAD),
    sp = Math.sin(c.p * RAD),
    cp = Math.cos(c.p * RAD),
    x = dx * cb - dy * sb,
    y = dx * sb + dy * cb,
    d = y * sp - dz * cp + c.D;
  return { x: VW / 2 + (FL * x) / d, y: VH / 2 - (FL * (y * cp + dz * sp)) / d, d };
}
export const angDiff = (a: number, b: number) => ((((b - a + 180) % 360) + 360) % 360) - 180,
  apart = (a: number, b: number) => (1 - Math.cos((a - b) * RAD)) / 2; // 0 = same direction, 1 = opposite

/* ---------- a picture that holds a piece of the route ---------- */
type Edge = [sides: number, top: number, bottom: number];
/** The part of the plan that is known before the camera is chosen. */
type RouteShape = Pick<Plan, "U" | "V" | "Z" | "M" | "S">;
export const FRAME: Edge = [640, 500, 620],
  WHOLE: Edge = [430, 430, 470]; // free edge around the route: sides, top, bottom
export const overview = (F: RouteShape, b: number) => frame(F, 0, F.U.length - 1, b, Math.min(+F.S.pitch, 46), WHOLE);
export function frame(
  F: RouteShape,
  i0: number,
  i1: number,
  b: number,
  p: number,
  [mx_, mt, mb]: Edge,
  dots = 260,
): Camera {
  // camera that sees the route points i0..i1
  const I: number[] = [];
  for (let i = i0; i < i1; i += Math.max(1, Math.floor((i1 - i0) / dots))) I.push(i);
  I.push(i1);
  const c = { u: 0, v: 0, D: 1e4, b, p, el: 0 };
  const cb = Math.cos(b * RAD),
    sb = Math.sin(b * RAD);
  let a0 = 1e9,
    a1 = -1e9,
    b0 = 1e9,
    b1 = -1e9;
  for (const i of I) {
    const x = F.U[i] * cb + F.V[i] * sb,
      y = -F.U[i] * sb + F.V[i] * cb;
    a0 = Math.min(a0, x);
    a1 = Math.max(a1, x);
    b0 = Math.min(b0, y);
    b1 = Math.max(b1, y);
  }
  const x = (a0 + a1) / 2,
    y = (b0 + b1) / 2;
  c.u = x * cb - y * sb;
  c.v = x * sb + y * cb;
  c.el = I.reduce((a, i) => a + F.Z[i] * (F.M[i] === "plane" ? 0 : 1), 0) / I.length;
  const k = mpu(c.v);
  for (let it = 0; it < 4; it++) {
    // distance, then the middle of what is seen
    let lo = 300,
      hi = 3e7;
    for (let q = 0; q < 42; q++) {
      const m = Math.sqrt(lo * hi);
      c.D = m;
      let ok = true;
      for (const i of I) {
        const s = camPoint(c, F.U[i], F.V[i], F.Z[i]);
        if (s.d < m * 0.1 || s.x < mx_ || s.x > VW - mx_ || s.y < mt || s.y > VH - mb) {
          ok = false;
          break;
        }
      }
      ok ? (hi = m) : (lo = m);
    }
    c.D = hi;
    let x0 = 1e9,
      x1 = -1e9,
      y0 = 1e9,
      y1 = -1e9;
    for (const i of I) {
      const s = camPoint(c, F.U[i], F.V[i], F.Z[i]);
      x0 = Math.min(x0, s.x);
      x1 = Math.max(x1, s.x);
      y0 = Math.min(y0, s.y);
      y1 = Math.max(y1, s.y);
    }
    const ex = (((x0 + x1) / 2 - VW / 2) * c.D) / FL,
      ey = (-((y0 + y1) / 2 - (VH + mt - mb) / 2) * c.D) / FL / Math.cos(c.p * RAD),
      E = ex * cb + ey * sb,
      No = -ex * sb + ey * cb;
    c.u += E / k;
    c.v -= No / k;
  }
  c.D = Math.max(c.D, 1300);
  return c;
}

/* ---------- mountains in the way ---------- */
// heights around one part, as fine as its picture needs
export async function loadGround(F: Plan, r: Part) {
  const k = mpu(F.V[r.i0]),
    R = r.D / k,
    z = clamp(Math.floor(Math.log2((k * 64) / (256 * r.D))), 4, 13),
    step = (0.4 * 256 * r.D) / 64 / k,
    Q: XY[] = [];
  let u = 9,
    v = 9;
  for (let i = r.i0; i <= r.i1; i++) {
    if (i < r.i1 && Math.hypot(F.U[i] - u, F.V[i] - v) < step) continue;
    u = F.U[i];
    v = F.V[i];
    for (const a of [-R, 0, R]) for (const b of [-R, 0, R]) Q.push([u + a, clamp(v + b, 1e-6, 1 - 1e-6)]);
  }
  await Dem.along(z, Q);
  r.h = (u, v) => {
    const a = Dem.at(z, u, v);
    return a === null ? F.h(u, v) : a * F.ex;
  };
}
export const eyeOf = (c: Camera): Spot => {
  const back = (c.D * Math.sin(c.p * RAD)) / mpu(c.v);
  return {
    u: c.u - back * Math.sin(c.b * RAD),
    v: c.v + back * Math.cos(c.b * RAD),
    z: c.el + c.D * Math.cos(c.p * RAD),
  };
};
export function blocked(h: Height, e: Spot, q: Spot, D: number) {
  for (let j = 1; j < 14; j++) {
    const f = j / 15;
    if (lerp(e.z, q.z, f) < h(lerp(e.u, q.u, f), lerp(e.v, q.v, f)) + 0.016 * D * (1 - f)) return true;
  }
  return false;
}
export const under = (h: Height, e: Spot, D: number) => e.z < h(e.u, e.v) + 0.07 * D;

/* ---------- distance of every part ---------- */
const TURNS = Array.from({ length: 24 }, (_, i) => i * 15);
// still camera: from which side the part is seen best; hid[i] = price of the direction TURNS[i]
export function bestSides(F: Plan, r: Part) {
  const I: number[] = [];
  for (let i = r.i0; i <= r.i1; i += Math.max(1, Math.floor((r.i1 - r.i0) / 24))) I.push(i);
  const C = TURNS.map((b) => frame(F, r.i0, r.i1, b, +F.S.pitch, FRAME, 40)),
    near = Math.min(...C.map((c) => c.D));
  r.hid = C.map((c) => {
    const e = eyeOf(c),
      n = I.filter((i) => blocked(r.h, e, { u: F.U[i], v: F.V[i], z: F.Z[i] }, c.D)).length;
    return n / I.length + 0.4 * (c.D / near - 1) + 0.12 * apart(c.b, 0) + (under(r.h, e, c.D) ? 0.3 : 0);
  });
}
export function side(R: Part[], before: number) {
  let best = 0,
    e = 1e9;
  TURNS.forEach((b, i) => {
    const s = R.reduce((a, r) => a + r.hid![i], 0) / R.length + 0.4 * apart(b, before);
    if (s < e) {
      e = s;
      best = b;
    }
  });
  return best;
}
const speed = (r: Part) => Math.max(...r.pieces.map((p) => ((p.k1 - p.k0) * 1000) / p.T)); // metres of the route in a second of the film
export function distances(F: Plan, R: Part[], far: number) {
  const S = F.S,
    top = Math.max(500, F.over.D * 0.9);
  if (S.cam !== "still") {
    // the camera goes along: near on short parts, farther on long ones
    const near = S.cam === "chase" ? 900 : 1400;
    for (const r of R) {
      r.c = r.fit;
      r.w = 1;
      r.D = clamp(Math.max(near, speed(r) * PACE) * far, 450, top);
    }
    keepNear(R, 1.8, (a, b) => Math.max(Math.sqrt(a * b), b * 0.85));
    return;
  }
  for (const r of R) {
    r.D = clamp(Math.min(r.fit.D * 1.04, Math.max(1250, speed(r) * PACE)) * far, 450, top);
    r.c = r.fit;
    r.b = r.b0;
  }
  // neighbours that fit into one picture share it: no zooming out and in again
  for (let i = 0; i < R.length;) {
    let j = i,
      best: { f: Camera; D: number; b: number } | null = null,
      lo = R[i].D,
      hi = R[i].D;
    while (j + 1 < R.length && R[j + 1].k1 - R[i].k0 < 400) {
      const n = R[j + 1],
        l = Math.min(lo, n.D),
        g = Math.max(hi, n.D),
        b = n.hid ? side(R.slice(i, j + 2), i ? R[i - 1].b : 0) : n.b0,
        f = frame(F, R[i].i0, n.i1, b, +S.pitch, FRAME),
        D = Math.max(f.D * 1.04 * Math.min(1, far), g);
      if (D > l * 2.4 || D > g * 1.5) break;
      best = { f, D, b };
      lo = l;
      hi = g;
      j++;
    }
    if (best) for (let k = i; k <= j; k++) Object.assign(R[k], { D: best.D, c: best.f, b: best.b });
    i = j + 1;
  }
  keepNear(R, 1.6, (a, b) => Math.max(a, b));
  for (const r of R) r.w = ss(r.c.D / r.D, 1.08, 1.9); // 0 = the picture stands, 1 = the camera travels with the vehicle
}
function keepNear(R: Part[], ratio: number, pick: (nearest: number, farthest: number) => number) {
  // neighbours with nearly the same distance keep one
  for (let i = 0; i < R.length;) {
    let j = i,
      lo = R[i].D,
      hi = lo;
    while (j + 1 < R.length && Math.max(hi, R[j + 1].D) / Math.min(lo, R[j + 1].D) <= ratio) {
      j++;
      lo = Math.min(lo, R[j].D);
      hi = Math.max(hi, R[j].D);
    }
    for (let k = i; k <= j; k++) R[k].D = pick(lo, hi);
    i = j + 1;
  }
}
export function moveTime(a: Part, b: Part) {
  // how long the camera needs to change from one part to the next, so that the eye can follow
  const z = Math.abs(Math.log2(b.D / a.D));
  if (a.w === 1 && b.w === 1) return z < 0.03 ? 0 : clamp(1.3 + z * 1.4, 1.8, 8);
  const k = mpu(a.c.v),
    p = (Math.hypot(b.c.u - a.c.u, b.c.v - a.c.v) * k) / Math.min(a.D, b.D),
    r = Math.abs(angDiff(a.b, b.b));
  if (z < 0.03 && p < 0.03 && r < 1 && a.w < 0.02 && b.w < 0.02) return 0;
  return clamp(1.3 + z * 1.4 + Math.min(4, p * 1.1) + r / 28, 1.8, 9);
}

/* ---------- which way the travelling camera looks ---------- */
// Goes through the film second by second and finds the calmest turning that keeps the vehicle, the line just drawn
// and the road ahead in sight. A = the camera without its direction, for every frame.
export async function turning(
  F: Plan,
  A: Pick<CameraPath, "u" | "v" | "el" | "D">,
  fps: number,
  breath: Breath,
): Promise<(x: number) => number> {
  const chase = F.S.cam === "chase",
    n = 48,
    deg = 360 / n,
    G = Math.ceil((A.u.length - 1) / fps) + 1,
    price: Float64Array[] = [],
    from: Int8Array[] = [];
  let old = new Float64Array(n);
  for (let g = 0; g < G; g++) {
    const i = Math.min(A.u.length - 1, g * fps),
      x = i / fps,
      r = F.parts[F.partAt(x)],
      h = r.h,
      D = Math.exp(A.D[i]),
      km = F.s[i],
      stands = x < F.t1 || x > r.t1,
      // direction of the road over a stretch as long as the picture; weak where the road only winds
      k = mpu(A.v[i]),
      a = F.at(Math.max(0, km - (0.12 * D) / 1000)),
      b = F.at(Math.min(F.km, km + (0.5 * D) / 1000)),
      dx = (b.u - a.u) * k,
      dy = (a.v - b.v) * k,
      head = Math.atan2(dx, dy) / RAD,
      sure = clamp(Math.hypot(dx, dy) / (0.62 * D), 0, 1),
      Q: [Spot, number][] = [[F.at(km), 3]];
    for (const s of [-3, -2, -1, 1, 2, 3, 4]) {
      const j = clamp(i + s * fps, 0, A.u.length - 1);
      if (Math.abs(F.s[j] - km) > 1e-6) Q.push([F.at(F.s[j]), s < 0 ? 1 : 0.7]);
    }
    const sum = Q.reduce((a, q) => a + q[1], 0),
      now = new Float64Array(n),
      way = new Int8Array(n);
    for (let b = 0; b < n; b++) {
      const c = { u: A.u[i], v: A.v[i], el: A.el[i], D, b: b * deg, p: F.pitch },
        e = eyeOf(c);
      let s = 0;
      for (const [q, w] of Q) if (blocked(h, e, q, D)) s += w;
      s = s / sum + (under(h, e, D) ? 0.35 : 0);
      s += chase ? 1.5 * sure * apart(c.b, head) : 0.16 * sure * apart(c.b, head) + 0.06 * apart(c.b, 0);
      if (x < F.t1 || x > F.t2) s += 0.5 * apart(c.b, F.over.b); // no big turn while zooming in and out
      // where it came from: turning costs, faster turning more
      let best = 1e9;
      const most = stands ? 2 : chase ? 2 : 1;
      for (let d = -most; d <= most; d++) {
        const v = old[(b - d + n) % n] + d * d * (stands ? 0.012 : chase ? 0.03 : 0.05);
        if (v < best) {
          best = v;
          way[b] = d;
        }
      }
      now[b] = (g ? best : 0) + s;
    }
    old = now;
    price.push(now);
    from.push(way);
    await breath();
  }
  const B = new Float64Array(G);
  let b = price[G - 1].indexOf(Math.min(...price[G - 1]));
  B[G - 1] = b * deg;
  for (let g = G - 1; g > 0; g--) {
    const d = from[g][b];
    B[g - 1] = B[g] - d * deg;
    b = (b - d + n) % n;
  }
  const turn = Math.round(B[0] / 360) * 360; // start near zero
  return (x: number) => {
    const y = clamp(x, 0, G - 1),
      g = Math.min(G - 2, Math.floor(y));
    return lerp(B[g], B[g + 1], y - g) - turn;
  };
}
