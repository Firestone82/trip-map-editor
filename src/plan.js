import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";
import { lang, locale, t } from "./i18n.js";
import {
  Dem,
  EARTH,
  MODES,
  RAD,
  clamp,
  dist,
  gauss,
  getJson,
  latOf,
  lerp,
  mx,
  my,
  pool,
  smoother,
  ss,
} from "./core.js";

/* ---------- from the trip to a film: speeds, pauses, camera and labels for every moment ---------- */
const FOV = 36.87 * RAD,
  SIM = 30,
  VW = 3840,
  VH = 2160,
  FL = (0.5 * VH) / Math.tan(FOV / 2); // all drawing sizes are in 4K units
const mpu = (v) => EARTH * Math.cos(latOf(v) * RAD); // metres per map unit at map height v
function camPoint(c, u, v, z) {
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
const angDiff = (a, b) => ((b - a + 540) % 360) - 180;

const AUTO = {
  title: "",
  sub: "",
  base: "esri",
  len: 0,
  dist: 0,
  pitch: 60,
  ex: 1.3,
  turn: "calm",
  bear: "0",
  view: "focus",
  wait: 1.5,
  col: null,
  km: true,
  alt: null,
  prof: null,
  towns: true,
  border: true,
  ahead: true,
  colors: true,
  intro: true,
  outro: true,
  credit: true,
  res: "1080",
  fps: "30",
};

async function buildPlan(P, S, note = () => {}) {
  const F = { S, P };
  /* route points, evenly spaced inside every leg; short legs get finer points, so hairpins stay */
  const U = [],
    V = [],
    K = [],
    M = [],
    legs = [];
  let k0 = 0;
  P.legs.forEach((l, li) => {
    let g = l.g.filter((c, i, a) => !i || dist(c, a[i - 1]) > 1e-6);
    if (g.length < 2) g = [l.g[0], l.g[l.g.length - 1]];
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
    legs.push({ mode: l.mode, k0, k1: k0 + L, i0: Math.max(0, i0 - (li ? 1 : 0)), i1: U.length - 1, step: L / n });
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
  const zl = (l) => {
      const L = l.k1 - l.k0;
      return L < 45 ? 13 : L < 160 ? 12 : L < 600 ? 10 : L < 2500 ? 8 : 6;
    },
    Z = new Float64Array(n);
  for (const l of legs) {
    const z = (l.z = zl(l)),
      Q = [];
    for (let i = l.i0; i <= l.i1; i++) Q.push([U[i], V[i]]);
    await Dem.along(z, Q);
    for (let i = l.i0; i <= l.i1; i++) Z[i] = Dem.at(z, U[i], V[i]) || 0;
  }
  F.ground = Z;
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
  const h = (F.h = (u, v) => {
    const a = Dem.at(zb, u, v);
    return (a === null ? 0 : a) * ex;
  });
  /* places with a label; a place visited twice has one label */
  const places = [],
    placeOf = P.pts.map((q, i) => {
      if (!q.name) return null;
      const k = i ? legs[i - 1].k1 : 0,
        a = F.at(k);
      let o = places.find((o) => o.name === q.name && Math.hypot(o.u - a.u, o.v - a.v) * mpu(a.v) < 250);
      if (!o) {
        o = { name: q.name, ic: q.ic, k, u: a.u, v: a.v, z: a.z, visits: [], first: false, last: false };
        places.push(o);
      }
      o.visits.push({ k, t: 0 });
      if (i === 0) o.first = true;
      if (i === P.pts.length - 1) o.last = true;
      return o;
    });
  /* parts from stop to stop; a piece = one means of transport inside a part */
  const parts = [];
  let cur = null;
  legs.forEach((l, i) => {
    if (!cur) {
      cur = { k0: l.k0, i0: l.i0, from: placeOf[i], pieces: [] };
      parts.push(cur);
    }
    const e = cur.pieces[cur.pieces.length - 1],
      q = P.pts[i + 1];
    if (e && e.mode === l.mode) e.k1 = l.k1;
    else cur.pieces.push({ mode: l.mode, k0: l.k0, k1: l.k1 });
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
  pcs.forEach((p) => (p.w = MODES[p.mode].w * Math.max(0.4, Math.sqrt(p.k1 - p.k0))));
  const W = pcs.reduce((a, p) => a + p.w, 0);
  F.parts = parts;
  /* camera of every part: the part in one picture when it is short enough, otherwise the camera travels along */
  const far = 2 ** +S.dist,
    over = overview(F, +S.bear);
  F.over = over;
  let hb = +S.bear;
  parts.forEach((r) => {
    if (S.turn === "follow") {
      const a = F.at(r.k0),
        b = F.at(r.k1),
        k = mpu(a.v),
        dx = (b.u - a.u) * k,
        dy = (a.v - b.v) * k;
      if (Math.hypot(dx, dy) > (r.k1 - r.k0) * 220) hb += angDiff(hb, Math.atan2(dx, dy) / RAD);
    }
    r.b = hb;
    r.fit = frame(F, r.i0, r.i1, r.b, +S.pitch, FRAME);
  });
  // the bigger the change of view, the longer the camera takes
  const far0 = (r) => Math.abs(Math.log2(over.D / r.fit.D)),
    zI = clamp(1.1 + far0(parts[0]) * 1.05, 3.7, 5.5),
    zO = clamp(1.1 + far0(parts[last]) * 1.05, 2.9, 5.5),
    tI = S.intro ? zI + 2.5 : 1.6,
    tO = S.outro ? zO + 3.3 : 1.6,
    timing = (mv) => {
      pcs.forEach((p) => (p.T = (mv * p.w) / W));
      cameras(F, parts, far);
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
  const mvA = clamp(4 + 2.6 * W, 8, 70 + 4 * last);
  let wt = timing(mvA);
  F.autoLen = Math.round(tI + tO + wt + mvA);
  const T = (F.T = S.len > 0 ? Math.max(+S.len, tI + tO + wt + Math.max(3, parts.length * 1.1)) : F.autoLen);
  if (S.len > 0) for (let i = 0; i < 3; i++) wt = timing(Math.max(3, parts.length, T - tI - tO - wt));
  const mv = pcs.reduce((a, p) => a + p.T, 0),
    spare = (T - tI - tO - mv - wt) / Math.max(1, mv);
  pcs.forEach((p) => (p.T *= 1 + Math.max(-0.6, spare)));
  const N = (F.N = Math.round(T * SIM) + 1),
    t1 = (F.t1 = tI),
    t2 = (F.t2 = T - tO);
  let now = tI;
  for (const r of parts) {
    // even speed inside a piece, soft start and stop, soft change between pieces
    const RT = r.pieces.reduce((a, p) => a + p.T, 0),
      m = Math.max(4, Math.round(RT * 60)),
      v = new Float64Array(m),
      dt = RT / m,
      ramp = Math.min(0.9, RT * 0.3);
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
  const partAt = (F.partAt = (x) => {
    let i = 0;
    while (i < last && x >= parts[i].end) i++;
    return i;
  });
  const kmAt = (F.kmAt = (x) => {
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
  const mu = gauss(pu, 0.6 * SIM),
    mvv = gauss(pv, 0.6 * SIM),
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
  const one = (r, i) => ({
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
      c = { u: lerp(c.u, n.u, y), v: lerp(c.v, n.v, y), el: lerp(c.el, n.el, y), L, b: c.b + angDiff(c.b, n.b) * e };
    }
    cu[i] = c.u;
    cv[i] = c.v;
    ce[i] = c.el;
    cD[i] = c.L;
    cb[i] = c.b;
  }
  const want = +S.pitch,
    raw = new Float64Array(N);
  for (let i = 0; i < N; i += 5) {
    // look more from above where a mountain would stand in the way
    let p = want;
    const c = { u: cu[i], v: cv[i], el: ce[i], D: Math.exp(cD[i]), b: cb[i], p };
    const q = F.at(s[i]),
      k = 1 / mpu(c.v);
    for (; p > 12; p -= 3) {
      c.p = p;
      const back = c.D * Math.sin(p * RAD) * k,
        eu = c.u - back * Math.sin(c.b * RAD),
        ev = c.v + back * Math.cos(c.b * RAD),
        ez = c.el + c.D * Math.cos(p * RAD);
      let ok = ez > h(eu, ev) + 0.07 * c.D;
      for (let j = 1; ok && j < 14; j++) {
        const f = j / 15,
          hh = h(lerp(eu, q.u, f), lerp(ev, q.v, f));
        if (lerp(ez, q.z, f) < hh + 0.004 * c.D * (1 - f) * 4) ok = false;
      }
      if (ok) break;
    }
    for (let j = 0; j < 5 && i + j < N; j++) raw[i + j] = p;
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
  const mix = (o, i, e) => {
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
  const o1 = S.turn === "follow" ? overview(F, A.b[N - 1]) : over;
  F.over2 = o1;
  for (let i = 0; i < N; i++) {
    const x = i / SIM;
    if (S.intro && x < t1) {
      const e = smoother((x - 1.9) / zI);
      mix(over, i, e);
      F.oi[i] = 1 - e;
    }
    if (S.outro && x > t2) {
      const e = 1 - smoother((x - t2 - 0.7) / zO);
      mix(o1, i, e);
      F.oi[i] = 1 - e;
    }
  }
  F.A = A;
  const cub = (a, x) => {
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
    };
  };
  /* which pieces of the route are drawn at time t, and how strongly */
  F.pieces = pcs;
  const DIM = S.view === "focus" ? 0.36 : 0;
  F.lines = (t, km) => {
    const L = [],
      o = F.oi[Math.round(clamp(t * SIM, 0, N - 1))],
      inI = t < t1,
      put = (kind, a, b, o) => {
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
  layStops(F);
  calmStops(F);
  layNames(F);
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
  const by = {};
  legs.forEach((l) => (by[l.mode] = (by[l.mode] || 0) + l.k1 - l.k0));
  F.by = Object.entries(by).sort((a, b) => b[1] - a[1]);
  return F;
}
function zoomAt(F, km) {
  for (const l of F.legs) if (km <= l.k1 + 1e-9) return l.z;
  return F.legs[F.legs.length - 1].z;
}
function greatCircle(a, b, n) {
  const v = (c) => {
      const p = c[1] * RAD,
        l = c[0] * RAD;
      return [Math.cos(p) * Math.cos(l), Math.cos(p) * Math.sin(l), Math.sin(p)];
    },
    A = v(a),
    B = v(b),
    w = Math.acos(clamp(A[0] * B[0] + A[1] * B[1] + A[2] * B[2], -1, 1));
  if (w < 1e-6) return [a, b];
  const o = [];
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
const FRAME = [640, 500, 620],
  WHOLE = [430, 430, 470]; // free edge around the route: sides, top, bottom
const overview = (F, b) => frame(F, 0, F.U.length - 1, b, Math.min(+F.S.pitch, 46), WHOLE);
function moveTime(a, b) {
  // how long the camera needs to change from one part to the next, so that the eye can follow
  const k = mpu(a.c.v),
    z = Math.abs(Math.log2(b.D / a.D)),
    p = (Math.hypot(b.c.u - a.c.u, b.c.v - a.c.v) * k) / Math.min(a.D, b.D),
    r = Math.abs(angDiff(a.b, b.b));
  const follow = a.w > 0.02 || b.w > 0.02;
  if (z < 0.03 && p < 0.03 && r < 1 && !follow) return 0;
  return clamp(1.1 + z * 1.05 + Math.min(1.4, p * 0.6) + r / 70, 1.6, 6);
}
function cameras(F, R, far) {
  for (const r of R) {
    const m = Math.max(...r.pieces.map((p) => ((p.k1 - p.k0) * 1000) / p.T));
    r.D = clamp(Math.min(r.fit.D * 1.04, Math.max(1250, m * 5.2)) * far, 450, Math.max(500, F.over.D * 0.9));
    r.c = r.fit;
    r.one = 0;
  }
  // neighbours that fit into one picture share it: no zooming out and in again
  for (let i = 0; i < R.length;) {
    let j = i,
      best = null,
      lo = R[i].D,
      hi = R[i].D;
    while (j + 1 < R.length && R[j + 1].k1 - R[i].k0 < 400) {
      const n = R[j + 1],
        l = Math.min(lo, n.D),
        g = Math.max(hi, n.D),
        f = frame(F, R[i].i0, n.i1, R[i].b, +F.S.pitch, FRAME),
        D = Math.max(f.D * 1.04 * Math.min(1, far), g);
      if (D > l * 2.4 || D > g * 1.5) break;
      best = { f, D };
      lo = l;
      hi = g;
      j++;
    }
    if (best) for (let k = i; k <= j; k++) Object.assign(R[k], { D: best.D, c: best.f, b: R[i].b, one: 1 });
    i = j + 1;
  }
  for (let i = 0; i < R.length;) {
    let j = i,
      lo = R[i].D,
      hi = lo;
    while (j + 1 < R.length && Math.max(hi, R[j + 1].D) / Math.min(lo, R[j + 1].D) <= 1.6) {
      j++;
      lo = Math.min(lo, R[j].D);
      hi = Math.max(hi, R[j].D);
    }
    for (let k = i; k <= j; k++) R[k].D = hi;
    i = j + 1;
  } // nearly the same distance: keep it
  for (const r of R) r.w = ss(r.c.D / r.D, 1.08, 1.9); // 0 = the picture stands, 1 = the camera travels with the vehicle
}
function frame(F, i0, i1, b, p, [mx_, mt, mb]) {
  // camera that sees the route points i0..i1
  const I = [];
  for (let i = i0; i < i1; i += Math.max(1, Math.floor((i1 - i0) / 260))) I.push(i);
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
/* ---------- names of towns, peaks and lakes from open vector tiles ---------- */
let PBF = null;
const VT = new Map();
async function placeNames(F) {
  if (!PBF) PBF = (await getJson("https://tiles.openfreemap.org/planet")).tiles[0];
  const L = F.km,
    zn = L < 70 ? 11 : L < 260 ? 9 : L < 900 ? 8 : 6,
    S = new Set(),
    add = (z, x, y) => {
      const n = 2 ** z;
      if (y >= 0 && y < n) S.add(z + "/" + (((x % n) + n) % n) + "/" + y);
    };
  for (const l of F.legs) {
    const z = l.mode === "plane" ? 5 : l.k1 - l.k0 < 70 ? 11 : zn,
      n = 2 ** z;
    for (let i = l.i0; i <= l.i1; i += 4)
      for (const [a, b] of [
        [-0.35, -0.35],
        [0.35, -0.35],
        [-0.35, 0.35],
        [0.35, 0.35],
      ])
        add(z, Math.floor(F.U[i] * n + a), Math.floor(F.V[i] * n + b));
  }
  const [u0, v0, u1, v1] = F.box;
  let zb = 10;
  while (
    zb > 1 &&
    (Math.floor(u1 * 2 ** zb) - Math.floor(u0 * 2 ** zb) + 1) *
      (Math.floor(v1 * 2 ** zb) - Math.floor(v0 * 2 ** zb) + 1) >
      16
  )
    zb--;
  for (let x = Math.floor(u0 * 2 ** zb); x <= Math.floor(u1 * 2 ** zb); x++)
    for (let y = Math.floor(v0 * 2 ** zb); y <= Math.floor(v1 * 2 ** zb); y++) add(zb, x, y);
  const R = new Map();
  await pool([...S].slice(0, 260), 10, async (k) => {
    let t = VT.get(k);
    if (!t) {
      try {
        const r = await fetch(PBF.replace("{z}/{x}/{y}", k));
        if (!r.ok) return;
        t = new VectorTile(new PbfReader(new Uint8Array(await r.arrayBuffer())));
        VT.set(k, t);
      } catch (_) {
        return;
      }
    }
    const [z, x, y] = k.split("/").map(Number),
      n = 2 ** z;
    for (const ln of ["place", "mountain_peak", "water_name"]) {
      const l = t.layers[ln];
      if (!l) continue;
      for (let i = 0; i < l.length; i++) {
        const f = l.feature(i),
          p = f.properties;
        if (f.type !== 1) continue;
        const nm = (p["name:" + lang] || p["name:latin"] || p.name || "").replace(/\s*[,(].*$/, "");
        if (!nm || /^\d+$/.test(nm)) continue;
        const c = p.class,
          q = f.loadGeometry()[0][0],
          u = (x + q.x / f.extent) / n,
          v = (y + q.y / f.extent) / n;
        let kind, pr, far;
        if (ln === "place") {
          if (c === "city") {
            kind = "town";
            pr = 1 + (p.rank || 9) * 0.12;
            far = 2.4e6 / (1 + (p.rank || 9) * 0.25);
          } else if (c === "town") {
            kind = "town";
            pr = 3 + (p.rank || 12) * 0.05;
            far = 125000;
          } else if (c === "village") {
            kind = "town";
            pr = 5.5;
            far = 11000;
          } else continue;
        } else if (ln === "mountain_peak") {
          if ((c !== "peak" && c !== "volcano") || !p.ele) continue;
          kind = "peak";
          pr = 5 - Math.min(1.5, p.ele / 2000) + (p.rank || 3) * 0.25;
          far = (p.rank || 3) <= 1 ? 20000 : 9000;
        } else {
          if (c !== "lake") continue;
          kind = "water";
          pr = 4;
          far = 38000;
        }
        const id = kind + nm + Math.round(u * 4000) + "/" + Math.round(v * 4000);
        if (!R.has(id))
          R.set(id, {
            n: nm,
            sub: kind === "peak" ? Math.round(p.ele).toLocaleString(locale) + " m" : "",
            kind,
            pr,
            far,
            u,
            v,
          });
      }
    }
  });
  const st = F.stops.map((q) => ({ n: q.name.toLowerCase(), u: q.u, v: q.v })),
    out = [];
  for (const q of [...R.values()].sort((a, b) => a.pr - b.pr)) {
    const k = mpu(q.v);
    if (
      st.some((s) => {
        const d = Math.hypot(s.u - q.u, s.v - q.v) * k;
        return d < 250 || (d < 9000 && (s.n.includes(q.n.toLowerCase()) || q.n.toLowerCase().includes(s.n)));
      })
    )
      continue;
    if (out.some((o) => o.n === q.n && o.kind === q.kind && Math.hypot(o.u - q.u, o.v - q.v) * k < 15000)) continue;
    q.z = F.h(q.u, q.v);
    out.push(q);
    if (out.length > 420) break;
  }
  return out;
}
/* ---------- where the labels sit ---------- */
const meas = document.createElement("canvas").getContext("2d");
const textW = (s, w, z) => {
  meas.font = `${w} 100px "Open Sans"`;
  return (meas.measureText(s).width * z) / 100;
};
const hit = (a, b) =>
  Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
const OFF = [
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
const tagW = (q) => textW(q.name, 700, 60) + 60 * (1.04 + 1.05),
  tagRect = (q, x, y, o) => {
    const w = q.w || (q.w = tagW(q)),
      X = x + o[0] + (o[0] ? Math.sign(o[0]) * Math.max(0, w / 2 - 54) : 0),
      Y = y + o[1];
    return [X - w / 2 - 16, Y - 68, X + w / 2 + 16, Y + 68];
  };
const crosses = (a, b, c, d) => {
  const o = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
};
const pinRect = (F, c, k) => {
  const q = F.at(k),
    a = camPoint(c, q.u, q.v, q.z);
  return [a.x - 105, a.y - 240, a.x + 105, a.y + 14];
};
function routeDots(F, c, i0, i1, n) {
  const L = [];
  for (let i = i0; i <= i1; i += Math.max(1, Math.floor((i1 - i0) / n))) {
    const s = camPoint(c, F.U[i], F.V[i], F.Z[i]);
    if (s.d > 0 && s.x > -200 && s.x < VW + 200 && s.y > -200 && s.y < VH + 200) L.push(s);
  }
  return L;
}
// best side for a label: V = moments to look at, each with camera, pin, route dots, labels and their rods already placed
function bestSide(q, V, keep) {
  let best = null;
  OFF.forEach((o, j) => {
    let e = j * 2600 - (o === keep ? 16000 : 0),
      r,
      rod;
    for (const s of V) {
      const a = camPoint(s.c, q.u, q.v, q.z);
      if (a.d <= 0 || a.x < 0 || a.x > VW || a.y < 0 || a.y > VH) continue;
      r = tagRect(q, a.x, a.y, o);
      rod = [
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
    if (!best || e < best.e) best = { e, o };
  });
  return best;
}
function layStops(F) {
  const S = F.stops,
    all = F.S.view === "all",
    add = (q, V, o) => {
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
  let before = new Map();
  for (const r of F.parts) {
    const V = [r.t0, (r.t0 + r.t1) / 2, r.t1 - 0.01].map((t) => {
        const c = F.cam(t);
        return {
          c,
          pin: pinRect(F, c, F.kmAt(t)),
          dots: routeDots(F, c, all ? 0 : r.i0, r.i1, 220),
          tags: [],
          rods: [],
        };
      }),
      Q = [r.to, r.from].filter(Boolean);
    if (all) Q.push(...S.filter((q) => q !== r.to && q !== r.from && q.t < r.t1).sort((a, b) => b.t - a.t));
    r.of = new Map();
    for (const q of Q) {
      const b = bestSide(q, V, before.get(q));
      r.of.set(q, b.o);
      add(q, V, b.o);
    }
    before = r.of;
  }
  for (const [key, c] of [
    ["o1", F.over],
    ["o2", F.over2],
  ]) {
    const V = [
      {
        c,
        pin: key === "o2" ? pinRect(F, c, F.km) : null,
        dots: routeDots(F, c, 0, F.U.length - 1, 700),
        tags: [],
        rods: [],
      },
    ];
    for (const q of [...S].sort((a, b) => (b.first || b.last) - (a.first || a.last) || a.k - b.k)) {
      const b = bestSide(q, V),
        a = camPoint(c, q.u, q.v, q.z),
        R = tagRect(q, a.x, a.y, b.o);
      q[key] = b.o;
      q[key + "v"] =
        q.first ||
        q.last ||
        (b.e < 30000 && !V[0].tags.some((r) => hit(R, r) > 0) && !(V[0].pin && hit(R, V[0].pin) > 0));
      if (q[key + "v"]) add(q, V, b.o);
    }
  }
}
function hidden(F, c, q) {
  // is a mountain between the camera and the place?
  const k = 1 / mpu(c.v),
    back = c.D * Math.sin(c.p * RAD) * k,
    eu = c.u - back * Math.sin(c.b * RAD),
    ev = c.v + back * Math.cos(c.b * RAD),
    ez = c.el + c.D * Math.cos(c.p * RAD);
  for (let j = 3; j < 20; j++) {
    const f = j / 20.5;
    if (lerp(ez, q.z, f) + 0.012 * c.D < F.h(lerp(eu, q.u, f), lerp(ev, q.v, f))) return true;
  }
  return false;
}
function stopState(F, q, t, c) {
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
    of = [0, 1].map((k) => lerp(lerp(A[k], B[k], x), ov[k], o));
  let a;
  if (S.view === "all") a = ss(t, q.t - 1.5, q.t - 1);
  else {
    const on = (r) => (r && (r.from === q || r.to === q) ? 1 : 0);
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
const nearVisit = (q, t) => Math.min(...q.visits.map((v) => Math.abs(t - v.t)));
function calmStops(F) {
  // labels never cover the vehicle or each other: the one of the place nearer in time stays
  const dt = 1 / 6,
    n = Math.ceil(F.T / dt) + 1;
  F.sdt = dt;
  const S = F.stops;
  S.forEach((q) => {
    q.on = null;
    q.vis = 1;
    q.tmp = new Float32Array(n);
  });
  for (let i = 0; i < n; i++) {
    const t = i * dt,
      c = F.cam(t),
      R = t > F.t1 - 0.9 && c.o < 0.6 ? [pinRect(F, c, F.kmAt(t))] : [],
      C = [];
    for (const q of S) {
      const s = stopState(F, q, t, c),
        a = camPoint(c, q.u, q.v, q.z);
      if (s.a < 0.03 || a.d < c.D * 0.12) {
        q.tmp[i] = 1;
        continue;
      }
      C.push([q, tagRect(q, a.x, a.y, s.of)]);
    }
    const ends = t > F.t2 && c.o > 0.3, // zooming out at the end: the names that stay go first
      rank = (q) => nearVisit(q, t) - q.vis * 2.5 - (ends && q.o2v ? 1e5 : 0);
    C.sort((a, b) => rank(a[0]) - rank(b[0]));
    for (const [q, r] of C) {
      const ok = c.o > 0.98 || !R.some((b) => hit(r, b) > 0);
      if (ok) R.push(r);
      q.tmp[i] = q.vis = ok ? 1 : 0;
    }
  }
  for (const q of S) {
    const seen = q.tmp,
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
    q.tmp = null;
  }
}
function layNames(F) {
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
  const hud = [2700, 1700, VW, VH],
    prof = [100, 1700, 1750, VH],
    title = [100, 1560, 2500, VH];
  for (let i = 0; i < n; i++) {
    const t = i * dt,
      c = F.cam(t),
      B = [];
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
    const C = [];
    for (const q of Q) {
      const a = camPoint(c, q.u, q.v, q.z);
      if (a.d < c.D * 0.25 || a.d > q.far * (q.vis ? 1.12 : 1)) continue;
      const r = q.r(a.x, a.y);
      if (r[0] < 30 || r[2] > VW - 30 || r[1] < 30 || r[3] > VH - 30) continue;
      C.push([q, r]);
    }
    C.sort((a, b) => a[0].pr - a[0].vis * 1.6 - (b[0].pr - b[0].vis * 1.6));
    let m = 0,
      pk = 0;
    const now = new Set();
    for (const [q, r] of C) {
      if (m >= 13) break;
      if (q.kind === "peak" && pk >= 4) continue;
      const g = q.vis ? 0 : 34;
      if (B.some((b) => hit([r[0] - g, r[1] - g, r[2] + g, r[3] + g], b) > 0)) continue;
      if (hidden(F, c, q)) continue;
      B.push(r);
      now.add(q);
      m++;
      if (q.kind === "peak") pk++;
    }
    for (const q of Q) {
      q.vis = now.has(q) ? 1 : 0;
      q.on[i] = q.vis;
    }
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

export { AUTO, FL, VH, VW, buildPlan, camPoint, hidden, mpu, stopState, tagRect, tagW, textW };
