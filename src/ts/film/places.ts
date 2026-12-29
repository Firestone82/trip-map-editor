import type { Part, PlaceName, Plan } from "../types.ts";
import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";
import { getJson, pool } from "../core/async.ts";
import { clamp } from "../core/math.ts";
import { mpu } from "./camera.ts";
import { lang, locale } from "../i18n.ts";
import { finest } from "../services/terrain.ts";

/* ---------- names of towns, peaks and lakes from open vector tiles ---------- */
let PBF: string | null = null; // address of the vector tiles
const VT = new Map<string, VectorTile>();
type Found = Omit<PlaceName, "z" | "on" | "w" | "r" | "vis">;
type Peak = Pick<PlaceName, "n" | "ele" | "pr" | "far" | "u" | "v">;
export async function placeNames(F: Plan) {
  if (!PBF) PBF = (await getJson<{ tiles: string[] }>("https://tiles.openfreemap.org/planet")).tiles[0];
  const L = F.km,
    zn = L < 70 ? 11 : L < 260 ? 9 : L < 900 ? 8 : 6,
    S = new Set<string>(),
    add = (z: number, x: number, y: number) => {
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
  // mountains around every part, in more detail where the camera is near
  for (const r of F.parts) {
    const k = mpu(F.V[r.i0]),
      z = clamp(Math.floor(Math.log2(k / (1.6 * r.D))), 6, 12),
      R = (1.1 * r.D) / k,
      n = 2 ** z;
    let u = 9,
      v = 9;
    for (let i = r.i0; i <= r.i1; i++) {
      if (i < r.i1 && Math.hypot(F.U[i] - u, F.V[i] - v) < 0.4 / n) continue;
      u = F.U[i];
      v = F.V[i];
      for (const a of [-R, 0, R]) for (const b of [-R, 0, R]) add(z, Math.floor((u + a) * n), Math.floor((v + b) * n));
    }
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
  const R = new Map<string, Found>();
  await pool([...S].slice(0, 400), 10, async (k) => {
    let t = VT.get(k);
    if (!t) {
      try {
        const r = await fetch(PBF!.replace("{z}/{x}/{y}", k));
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
        let nm = String(p["name:" + lang] || p["name:latin"] || p.name || "").replace(/\s*[,(].*$/, "");
        if (ln === "mountain_peak") nm = nm.split(/\s+[-–/]\s+/)[0]; // one of the names in more languages
        if (!nm || /^\d+$/.test(nm)) continue;
        const c = p.class,
          q = f.loadGeometry()[0][0],
          u = (x + q.x / f.extent) / n,
          v = (y + q.y / f.extent) / n;
        let kind: PlaceName["kind"], pr: number, far: number;
        if (ln === "place") {
          if (c === "city") {
            kind = "town";
            pr = 1 + (+(p.rank ?? 0) || 9) * 0.12;
            far = 2.4e6 / (1 + (+(p.rank ?? 0) || 9) * 0.25);
          } else if (c === "town") {
            kind = "town";
            pr = 3 + (+(p.rank ?? 0) || 12) * 0.05;
            far = 125000;
          } else if (c === "village") {
            kind = "town";
            pr = 5.5;
            far = 11000;
          } else continue;
        } else if (ln === "mountain_peak") {
          if ((c !== "peak" && c !== "volcano") || !p.ele) continue;
          kind = "peak";
          pr = far = 0; // see below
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
            sub: kind === "peak" ? Math.round(+p.ele!).toLocaleString(locale) + " m" : "",
            kind,
            ele: +(p.ele ?? 0) || 0,
            pr,
            far,
            u,
            v,
          });
      }
    }
  });
  rankPeaks(
    F,
    [...R.values()].filter((q) => q.kind === "peak"),
  );
  const st = F.stops.map((q) => ({ n: q.name.toLowerCase(), u: q.u, v: q.v })),
    out: PlaceName[] = [];
  for (const q of [...R.values()].filter((q) => q.far).sort((a, b) => a.pr - b.pr)) {
    const k = mpu(q.v);
    if (
      st.some((s) => {
        const d = Math.hypot(s.u - q.u, s.v - q.v) * k;
        return d < 250 || (d < 9000 && (s.n.includes(q.n.toLowerCase()) || q.n.toLowerCase().includes(s.n)));
      })
    )
      continue;
    if (out.some((o) => o.n === q.n && o.kind === q.kind && Math.hypot(o.u - q.u, o.v - q.v) * k < 15000)) continue;
    // the label itself is measured and timed in layNames
    out.push({ ...q, z: finest(q.u, q.v) * F.ex, on: new Float32Array(), w: 0, r: () => [0, 0, 0, 0], vis: 0 });
    if (out.length > 2500) break;
  }
  return out;
}
// A mountain is worth a name when there is no higher one near it: the farther the next higher one, the farther it is seen.
// Shoulders of a ridge and hills that hardly stand out are left out.
export function rankPeaks(F: Pick<Plan, "U" | "V"> & { parts: Pick<Part, "i0" | "i1">[] }, L: Peak[]) {
  const way: number[] = [];
  for (const r of F.parts) for (let i = r.i0; i <= r.i1; i += Math.max(1, Math.floor((r.i1 - r.i0) / 12))) way.push(i);
  L.sort((a, b) => b.ele - a.ele);
  L.forEach((q, i) => {
    const k = mpu(q.v);
    let own = 60000; // metres to the next higher mountain
    for (let j = 0; j < i; j++) {
      const d = Math.hypot(L[j].u - q.u, L[j].v - q.v) * k;
      if (d < own && L[j].n !== q.n) own = d;
    }
    const seen = clamp(own * 7, 5000, 90000);
    if (own < 450 || !way.some((i) => Math.hypot(F.U[i] - q.u, F.V[i] - q.v) * k < seen)) return;
    const top = finest(q.u, q.v),
      ring = (m: number) =>
        Array.from({ length: 8 }, (_, a) =>
          finest(q.u + (m / k) * Math.cos((a * Math.PI) / 4), q.v + (m / k) * Math.sin((a * Math.PI) / 4)),
        ),
      around = ring(1200),
      rise = top - around.reduce((a, b) => a + b) / 8;
    if (Math.max(...ring(400)) > top + 40) return; // the slope goes on up
    if (rise < Math.max(40, 0.17 * (Math.max(...around) - Math.min(...around)))) return;
    q.far = seen;
    q.pr = 4.4 - 0.45 * Math.log2(own / 1000) - Math.min(0.8, rise / 600);
  });
}
