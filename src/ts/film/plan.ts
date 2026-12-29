import type {
  Camera,
  FilmLeg,
  FilmSettings,
  LngLat,
  Mode,
  Part,
  Piece,
  Plan,
  RouteLine,
  Stop,
  Trip,
  XY,
} from "../types.ts";
import { pool } from "../core/async.ts";
import { dist, mx, my } from "../core/geo.ts";
import { RAD, clamp, gauss, lerp, smoother, ss } from "../core/math.ts";
import { MODES } from "../core/transport.ts";
import {
  FRAME,
  angDiff,
  bestSides,
  blocked,
  distances,
  eyeOf,
  frame,
  loadGround,
  moveTime,
  mpu,
  overview,
  side,
  turning,
  under,
} from "./camera.ts";
import { calmStops, layNames, layStops } from "./labels.ts";
import { placeNames } from "./places.ts";
import { t } from "../i18n.ts";
import { Dem } from "../services/terrain.ts";

/* ---------- from the trip to a film: speeds, pauses, camera and labels for every moment ---------- */
const SIM = 30; // moments of the camera path in a second

export class Stopped extends Error {} // newer settings came, this film is not needed any more
// note = what is being done, alive = false when the work should end
export async function buildPlan(
  P: Trip,
  S: FilmSettings,
  note: (text: string) => void = () => {},
  alive = () => true,
): Promise<Plan> {
  const F = { S, P } as Plan; // filled step by step below
  let rest = performance.now();
  const breath = async () => {
    // lets the page draw and react during long counting
    if (performance.now() - rest < 30) return;
    await new Promise<unknown>((r) => {
      const c = new MessageChannel();
      c.port1.onmessage = r;
      c.port2.postMessage(0);
    });
    if (!alive()) throw new Stopped();
    rest = performance.now();
  };
  /* route points, evenly spaced inside every leg; short legs get finer points, so hairpins stay */
  const U: number[] = [],
    V: number[] = [],
    K: number[] = [],
    M: Mode[] = [],
    legs: FilmLeg[] = [];
  let k0 = 0;
  P.legs.forEach((l, li) => {
    const line = l.g!;
    let g = line.filter((c, i, a) => !i || dist(c, a[i - 1]) > 1e-6);
    if (g.length < 2) g = [line[0], line[line.length - 1]];
    if (l.mode === "plane" && g.length === 2) g = greatCircle(g[0], g[1], 120);
    const d = [0];
    for (let i = 1; i < g.length; i++) d.push(d[i - 1] + dist(g[i - 1], g[i]));
    const L = Math.max(d[d.length - 1], 1e-4),
      step = clamp(L / 1600, 0.004, 0.25),
      n = Math.max(2, Math.ceil(L / step)),
      i0 = U.length;
    let j = 0;
    for (let i = li ? 1 : 0; i <= n; i++) {
      const q = (L * i) / n;
      while (j < g.length - 2 && d[j + 1] < q) j++;
      const t = d[j + 1] > d[j] ? clamp((q - d[j]) / (d[j + 1] - d[j]), 0, 1) : 0;
      U.push(mx(lerp(g[j][0], g[j + 1][0], t)));
      V.push(my(lerp(g[j][1], g[j + 1][1], t)));
      K.push(k0 + q);
      M.push(l.mode);
    }
    legs.push({
      mode: l.mode,
      k0,
      k1: k0 + L,
      i0: Math.max(0, i0 - (li ? 1 : 0)),
      i1: U.length - 1,
      step: L / n,
      z: 0,
    });
    k0 += L;
  });
  const n = U.length;
  F.U = U;
  F.V = V;
  F.K = K;
  F.M = M;
  F.legs = legs;
  F.km = k0;
  /* heights */
  note(t("Načítám výšky terénu…"));
  const zl = (l: FilmLeg) => {
      const L = l.k1 - l.k0;
      return L < 45 ? 13 : L < 160 ? 12 : L < 600 ? 10 : L < 2500 ? 8 : 6;
    },
    Z = new Float64Array(n);
  for (const l of legs) {
    const z = (l.z = zl(l)),
      Q: XY[] = [];
    for (let i = l.i0; i <= l.i1; i++) Q.push([U[i], V[i]]);
    await Dem.along(z, Q);
    for (let i = l.i0; i <= l.i1; i++) Z[i] = Dem.at(z, U[i], V[i]) || 0;
  }
  const ex = (F.ex = +S.ex),
    D3 = new Float64Array(n);
  for (let i = 0; i < n; i++) D3[i] = Z[i] * ex;
  for (const l of legs)
    if (l.mode === "cable" || l.mode === "plane") {
      const a = D3[l.i0],
        b = D3[l.i1],
        h = l.mode === "plane" ? Math.min(11000, (l.k1 - l.k0) * 130) : 18 * ex;
      for (let i = l.i0; i <= l.i1; i++) {
        const t = (K[i] - l.k0) / (l.k1 - l.k0);
        D3[i] =
          l.mode === "plane"
            ? lerp(a, b, t) + h * Math.sin(Math.PI * t)
            : Math.max(D3[i] + 6 * ex, lerp(a, b, t) + h * 4 * t * (1 - t));
      }
    }
  F.Z = D3;
  const altS = new Float64Array(n);
  for (const l of legs) altS.set(gauss(Z.subarray(l.i0, l.i1 + 1), clamp(0.05 / l.step, 1, 12)), l.i0);
  F.alt = altS;
  F.at = (km) => {
    let a = 0,
      b = n - 1;
    while (b - a > 1) {
      const m = (a + b) >> 1;
      K[m] <= km ? (a = m) : (b = m);
    }
    const t = K[b] > K[a] ? clamp((km - K[a]) / (K[b] - K[a]), 0, 1) : 0;
    return {
      i: a,
      t,
      u: lerp(U[a], U[b], t),
      v: lerp(V[a], V[b], t),
      z: lerp(D3[a], D3[b], t),
      alt: lerp(altS[a], altS[b], t),
      m: M[b],
    };
  };
  /* wide heights around the route, for camera and hidden labels */
  let u0 = Math.min(...U.filter((_, i) => i % 5 === 0 || i === n - 1)),
    u1 = Math.max(...U.filter((_, i) => i % 5 === 0 || i === n - 1)),
    v0 = Math.min(...V.filter((_, i) => i % 5 === 0 || i === n - 1)),
    v1 = Math.max(...V.filter((_, i) => i % 5 === 0 || i === n - 1));
  const pad = Math.max(u1 - u0, v1 - v0, 2500 / mpu(v0)) * 0.45 + 1500 / mpu(v0);
  u0 -= pad;
  u1 += pad;
  v0 = Math.max(1e-6, v0 - pad);
  v1 = Math.min(1 - 1e-6, v1 + pad);
  let zb = 12;
  while (
    zb > 2 &&
    (Math.floor(u1 * 2 ** zb) - Math.floor(u0 * 2 ** zb) + 1) *
      (Math.floor(v1 * 2 ** zb) - Math.floor(v0 * 2 ** zb) + 1) >
      42
  )
    zb--;
  await Dem.box(zb, u0, v0, u1, v1);
  F.box = [u0, v0, u1, v1];
  const h = (F.h = (u: number, v: number) => {
    const a = Dem.at(zb, u, v);
    return (a === null ? 0 : a) * ex;
  });
  /* places with a label; a place visited twice has one label */
  const places: Stop[] = [],
    placeOf = P.pts.map((q, i) => {
      if (!q.name) return null;
      const k = i ? legs[i - 1].k1 : 0,
        a = F.at(k);
      let o = places.find((o) => o.name === q.name && Math.hypot(o.u - a.u, o.v - a.v) * mpu(a.v) < 250);
      if (!o) {
        o = {
          name: q.name,
          ic: q.ic,
          k,
          u: a.u,
          v: a.v,
          z: a.z,
          visits: [],
          first: false,
          last: false,
        } as unknown as Stop;
        places.push(o);
      }
      o.visits.push({ k, t: 0 });
      if (i === 0) o.first = true;
      if (i === P.pts.length - 1) o.last = true;
      return o;
    });
  /* parts from stop to stop; a piece = one means of transport inside a part */
  const parts: Part[] = [];
  let cur: Part | null = null;
  legs.forEach((l, i) => {
    if (!cur) {
      cur = { k0: l.k0, i0: l.i0, from: placeOf[i], pieces: [] as Piece[] } as Part;
      parts.push(cur);
    }
    const e = cur.pieces[cur.pieces.length - 1],
      q = P.pts[i + 1];
    if (e && e.mode === l.mode) e.k1 = l.k1;
    else cur.pieces.push({ mode: l.mode, k0: l.k0, k1: l.k1, w: 0, T: 0 });
    cur.k1 = l.k1;
    cur.i1 = l.i1;
    cur.to = placeOf[i + 1];
    if (q.stop && i < legs.length - 1) {
      cur.pause = q.pause == null ? +S.wait : +q.pause;
      cur = null;
    }
  });
  const last = parts.length - 1,
    pcs = parts.flatMap((r) => r.pieces);
  // film time of a piece: every part gets a few seconds to be seen, long ones only a little more
  for (const r of parts)
    for (const p of r.pieces)
      p.w = 4.4 / r.pieces.length + 2.2 * Math.sqrt(MODES[p.mode].w) * Math.log2(1 + (p.k1 - p.k0) / 1.5);
  const W = pcs.reduce((a, p) => a + p.w, 0),
    mvA = W * (1 + 0.8 * Math.exp(-W / 50)); // a trip with few parts has time to spare
  F.parts = parts;
  const far = 2 ** +S.dist,
    auto = S.bear === "auto" || S.cam === "chase",
    b0 = auto ? 0 : +S.bear,
    over = overview(F, b0);
  F.over = over;
  for (const r of parts) {
    r.b0 = r.b = b0;
    r.fit = frame(F, r.i0, r.i1, b0, +S.pitch, FRAME);
    await breath();
  }
  pcs.forEach((p) => (p.T = (mvA * p.w) / W));
  distances(F, parts, far);
  note(t("Hledám nejlepší pohled…"));
  await pool(parts, 6, (r) => loadGround(F, r));
  if (S.cam === "still" && auto)
    for (const [i, r] of parts.entries()) {
      bestSides(F, r);
      r.b0 = side([r], i ? parts[i - 1].b0 : 0);
      r.fit = frame(F, r.i0, r.i1, r.b0, +S.pitch, FRAME);
      await breath();
    }
  // the bigger the change of view, the longer the camera takes
  const far0 = (r: Part) => Math.abs(Math.log2(over.D / r.D)),
    zI = clamp(1.3 + far0(parts[0]) * 1.4, 3.7, 8),
    zO = clamp(1.3 + far0(parts[last]) * 1.4, 2.9, 8),
    tI = S.intro ? zI + 2.5 : 1.6,
    tO = S.outro ? zO + 3.3 : 1.6,
    timing = (mv: number) => {
      pcs.forEach((p) => (p.T = (mv * p.w) / W));
      distances(F, parts, far);
      let s = 0;
      parts.forEach((r, i) => {
        r.wait = 0;
        r.move = 0;
        if (i < last) {
          r.move = moveTime(r, parts[i + 1]);
          r.wait = r.move ? Math.max(r.pause, r.move + 0.75) : r.pause;
        }
        s += r.wait;
      });
      return s;
    };
  let wt = timing(mvA);
  F.autoLen = Math.round(tI + tO + wt + mvA);
  const T = (F.T = S.len > 0 ? Math.max(+S.len, tI + tO + wt + Math.max(3, parts.length * 1.1)) : F.autoLen);
  if (S.len > 0) for (let i = 0; i < 3; i++) wt = timing(Math.max(3, parts.length, T - tI - tO - wt));
  const mv = pcs.reduce((a, p) => a + p.T, 0),
    spare = (T - tI - tO - mv - wt) / Math.max(1, mv);
  pcs.forEach((p) => (p.T *= 1 + Math.max(-0.6, spare)));
  const N = Math.round(T * SIM) + 1,
    t1 = (F.t1 = tI),
    t2 = (F.t2 = T - tO);
  let now = tI;
  for (const r of parts) {
    // even speed inside a piece, soft start and stop, soft change between pieces
    const RT = r.pieces.reduce((a, p) => a + p.T, 0),
      m = Math.max(4, Math.round(RT * 60)),
      v = new Float64Array(m),
      dt = RT / m,
      ramp = Math.min(1.2, RT * 0.3);
    let q = 0,
      e = r.pieces[0].T;
    for (let i = 0; i < m; i++) {
      const x = (i + 0.5) * dt;
      while (x > e && q < r.pieces.length - 1) e += r.pieces[++q].T;
      const p = r.pieces[q];
      v[i] = (p.k1 - p.k0) / p.T;
    }
    const w = gauss(v, 0.35 / dt);
    let c = 0;
    const C = [0];
    for (let i = 0; i < m; i++) {
      const x = (i + 0.5) * dt;
      c += w[i] * ss(x, -0.1, ramp) * ss(RT - x, -0.1, ramp);
      C.push(c);
    }
    r.t0 = now;
    r.t1 = now + RT;
    r.f = (x) => {
      const y = clamp((x - r.t0) / dt, 0, m),
        i = Math.min(m - 1, Math.floor(y));
      return r.k0 + ((r.k1 - r.k0) * lerp(C[i], C[i + 1], y - i)) / c;
    };
    now = r.t1 + r.wait;
    r.end = now;
    const d = r.wait - r.move;
    r.m0 = r.t1 + Math.min(0.4, d * 0.5);
    r.m1 = r.m0 + r.move; // the camera moves between m0 and m1, the vehicle stands
  }
  parts[last].end = T;
  const partAt = (F.partAt = (x: number) => {
    let i = 0;
    while (i < last && x >= parts[i].end) i++;
    return i;
  });
  const kmAt = (F.kmAt = (x: number) => {
    const r = parts[partAt(x)];
    return x <= r.t0 ? r.k0 : x < r.t1 ? r.f(x) : r.k1;
  });
  // how far the picture has changed from part i to the next one (0..1)
  F.turnOver = (x) => {
    const i = partAt(x),
      r = parts[i];
    return { i, x: i < last && x > r.m0 ? ss(x, r.m0, r.m0 + Math.max(0.7, Math.min(1.2, r.move || 0.7))) : 0 };
  };
  places.forEach((o) => {
    o.visits.forEach((q) => {
      q.t = 0;
      for (const r of parts)
        if (q.k <= r.k0 + 1e-9) {
          q.t = r.t0;
          break;
        } else if (q.k <= r.k1 + 1e-9) {
          q.t = r.t1;
          break;
        }
    });
    o.t = o.first ? tI - 0.6 : o.visits[0].t;
  });
  F.stops = places;
  /* camera for every moment */
  const s = new Float64Array(N),
    pu = new Float64Array(N),
    pv = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    s[i] = kmAt(i / SIM);
    const q = F.at(s[i]);
    pu[i] = q.u;
    pv[i] = q.v;
  }
  F.s = s;
  const calm = { still: 0.6, follow: 1.1, chase: 0.7 }[S.cam] * SIM,
    mu = gauss(pu, calm),
    mvv = gauss(pv, calm),
    el = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const a = Dem.at(zoomAt(F, s[i]), mu[i], mvv[i]);
    el[i] = a === null ? h(mu[i], mvv[i]) : a * ex;
    const q = F.at(s[i]);
    if (q.m === "plane" || q.m === "cable") el[i] = Math.max(el[i], q.z * 0.92 + el[i] * 0.08);
  }
  const me = gauss(el, 0.9 * SIM),
    cu = new Float64Array(N),
    cv = new Float64Array(N),
    cD = new Float64Array(N),
    ce = new Float64Array(N),
    cb = new Float64Array(N),
    cp = new Float64Array(N);
  const one = (r: Part, i: number) => ({
    u: lerp(r.c.u, mu[i], r.w),
    v: lerp(r.c.v, mvv[i], r.w),
    el: lerp(r.c.el, me[i], r.w),
    L: Math.log(r.D),
    b: r.b,
  });
  for (let i = 0; i < N; i++) {
    const x = i / SIM,
      j = partAt(x),
      r = parts[j];
    let c = one(r, i);
    if (j < last && r.move && x > r.m0) {
      const n = one(parts[j + 1], i),
        e = smoother((x - r.m0) / r.move),
        L = lerp(c.L, n.L, e),
        k = Math.exp(n.L - c.L),
        y = Math.abs(k - 1) < 0.04 ? e : clamp((Math.exp(L - c.L) - 1) / (k - 1), 0, 1);
      // a long way to the next picture: zoom out on the way, so that the ground does not rush by
      const way = (Math.hypot(n.u - c.u, n.v - c.v) * mpu(c.v)) / Math.exp(Math.max(c.L, n.L)),
        rise = Math.log(Math.max(1, way / 0.55)) * Math.sin(Math.PI * e) ** 2;
      c = {
        u: lerp(c.u, n.u, y),
        v: lerp(c.v, n.v, y),
        el: lerp(c.el, n.el, y),
        L: L + rise,
        b: c.b + angDiff(c.b, n.b) * e,
      };
    }
    cu[i] = c.u;
    cv[i] = c.v;
    ce[i] = c.el;
    cD[i] = c.L;
    cb[i] = i ? cb[i - 1] + angDiff(cb[i - 1], c.b) : c.b; // without jumps from 359° to 0°
  }
  F.pitch = S.cam === "chase" ? Math.min(+S.pitch + 7, 76) : +S.pitch;
  const path = { u: cu, v: cv, el: ce, D: cD };
  if (S.cam !== "still") {
    if (auto) {
      const look = await turning(F, path, SIM, breath);
      for (let i = 0; i < N; i++) cb[i] = look(i / SIM);
      cb.set(gauss(cb, 1.3 * SIM));
    }
    if (S.cam === "chase")
      for (let i = 0; i < N; i++) {
        // the vehicle rides lower in the picture, so there is more to see ahead
        const q = (0.24 * Math.exp(cD[i])) / mpu(cv[i]);
        cu[i] += q * Math.sin(cb[i] * RAD);
        cv[i] -= q * Math.cos(cb[i] * RAD);
      }
  }
  const raw = new Float64Array(N);
  for (let i = 0; i < N; i += 5) {
    // look more from above where a mountain would still stand in the way
    let p = F.pitch;
    const c = { u: cu[i], v: cv[i], el: ce[i], D: Math.exp(cD[i]), b: cb[i], p },
      h = parts[partAt(i / SIM)].h,
      Q = [0, -1.5, 1.5].map((s) => F.at(F.s[clamp(Math.round(i + s * SIM), 0, N - 1)]));
    for (; p > 12; p -= 3) {
      c.p = p;
      const e = eyeOf(c);
      if (!under(h, e, c.D) && !Q.some((q) => blocked(h, e, q, c.D))) break;
    }
    for (let j = 0; j < 5 && i + j < N; j++) raw[i + j] = p;
    await breath();
  }
  const w = Math.round(1.1 * SIM);
  for (let i = 0; i < N; i++) {
    let m = 99;
    for (let j = Math.max(0, i - w); j <= Math.min(N - 1, i + w); j += 3) m = Math.min(m, raw[j]);
    cp[i] = m;
  }
  cp.set(gauss(cp, 0.8 * SIM));
  const A = { u: cu, v: cv, D: cD, el: ce, b: cb, p: cp };
  /* the whole trip at the start and at the end */
  const mix = (o: Camera, i: number, e: number) => {
    const D0 = Math.log(o.D),
      D1 = A.D[i],
      L = lerp(D0, D1, e),
      r = Math.exp(D0 - D1),
      x = Math.abs(r - 1) < 0.04 ? 1 - e : clamp((Math.exp(L - D1) - 1) / (r - 1), 0, 1);
    A.u[i] = lerp(A.u[i], o.u, x);
    A.v[i] = lerp(A.v[i], o.v, x);
    A.el[i] = lerp(A.el[i], o.el, x);
    A.D[i] = L;
    A.b[i] = A.b[i] + angDiff(A.b[i], o.b) * (1 - e);
    A.p[i] = lerp(o.p, A.p[i], e);
  };
  F.oi = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const x = i / SIM;
    if (S.intro && x < t1) {
      const e = smoother((x - 1.9) / zI);
      mix(over, i, e);
      F.oi[i] = 1 - e;
    }
    if (S.outro && x > t2) {
      const e = 1 - smoother((x - t2 - 0.7) / zO);
      mix(over, i, e);
      F.oi[i] = 1 - e;
    }
  }
  const cub = (a: Float64Array, x: number) => {
    const i = clamp(Math.floor(x), 0, N - 1),
      f = x - i,
      p = a[Math.max(0, i - 1)],
      q = a[i],
      r = a[Math.min(N - 1, i + 1)],
      z = a[Math.min(N - 1, i + 2)];
    return q + 0.5 * f * (r - p + f * (2 * p - 5 * q + 4 * r - z + f * (3 * (q - r) + z - p)));
  };
  F.cam = (x) => {
    x = clamp(x * SIM, 0, N - 1);
    return {
      u: cub(A.u, x),
      v: cub(A.v, x),
      el: cub(A.el, x),
      D: Math.exp(cub(A.D, x)),
      b: cub(A.b, x),
      p: clamp(cub(A.p, x), 0, 80),
      o: F.oi[Math.round(x)],
      h: parts[partAt(x / SIM)].h,
    };
  };
  /* which pieces of the route are drawn at time t, and how strongly */
  F.pieces = pcs;
  const DIM = S.view === "focus" ? 0.36 : 0;
  F.lines = (t, km) => {
    const L: RouteLine[] = [],
      o = F.oi[Math.round(clamp(t * SIM, 0, N - 1))],
      inI = t < t1,
      put = (kind: RouteLine["kind"], a: number, b: number, o: number) => {
        if (b > a && o > 0.01) L.push({ kind, a, b, o });
      };
    if (S.view === "all") {
      if (S.ahead) put("ahead", km, F.km, 1);
      put("done", 0, km, 1);
      return L;
    }
    const { i, x } = F.turnOver(t),
      r = parts[i],
      p = parts[i - 1],
      n = parts[i + 1],
      whole = S.outro && t > t2 ? ss(o, 0.15, 0.7) : 0;
    if (S.ahead) {
      put("ahead", km, r.k1, 1);
      if (n) put("ahead", n.k0, n.k1, x);
      if (inI) put("ahead", r.k1, F.km, ss(o, 0.2, 0.8));
    }
    if (whole) {
      put("done", 0, r.k0, whole);
      put("done", r.k0, km, 1);
    } else {
      if (p) put("done", p.k0, p.k1, DIM * (1 - x));
      put("done", r.k0, km, n ? lerp(1, DIM, x) : 1);
    }
    return L;
  };
  note(t("Hledám města, hory a jezera…"));
  F.names = S.towns ? await placeNames(F).catch(() => []) : [];
  await layStops(F, breath);
  await calmStops(F, breath);
  await layNames(F, breath);
  let up = 0,
    dn = 0,
    ref = altS[0];
  for (let i = 0; i < n; i++) {
    if (M[i] === "plane" || M[i] === "cable") {
      ref = altS[i];
      continue;
    }
    if (altS[i] > ref + 4) {
      up += altS[i] - ref;
      ref = altS[i];
    } else if (altS[i] < ref - 4) {
      dn += ref - altS[i];
      ref = altS[i];
    }
  }
  F.up = up;
  F.down = dn;
  const by: Partial<Record<Mode, number>> = {};
  legs.forEach((l) => (by[l.mode] = (by[l.mode] || 0) + l.k1 - l.k0));
  F.by = (Object.entries(by) as [Mode, number][]).sort((a, b) => b[1] - a[1]);
  return F;
}
function zoomAt(F: Plan, km: number) {
  for (const l of F.legs) if (km <= l.k1 + 1e-9) return l.z;
  return F.legs[F.legs.length - 1].z;
}
function greatCircle(a: LngLat, b: LngLat, n: number): LngLat[] {
  const v = (c: LngLat) => {
      const p = c[1] * RAD,
        l = c[0] * RAD;
      return [Math.cos(p) * Math.cos(l), Math.cos(p) * Math.sin(l), Math.sin(p)];
    },
    A = v(a),
    B = v(b),
    w = Math.acos(clamp(A[0] * B[0] + A[1] * B[1] + A[2] * B[2], -1, 1));
  if (w < 1e-6) return [a, b];
  const o: LngLat[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n,
      p = Math.sin((1 - t) * w) / Math.sin(w),
      q = Math.sin(t * w) / Math.sin(w),
      x = p * A[0] + q * B[0],
      y = p * A[1] + q * B[1],
      z = p * A[2] + q * B[2];
    o.push([Math.atan2(y, x) / RAD, Math.atan2(z, Math.hypot(x, y)) / RAD]);
  }
  o[0] = a;
  o[n] = b;
  return o;
}
