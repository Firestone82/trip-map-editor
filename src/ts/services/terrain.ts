import type { XY } from "../types.ts";
import { pool, sleep } from "../core/async.ts";

/* ---------- heights from open elevation tiles (terrarium coding) ---------- */
interface Tile {
  /** 256 × 256 heights in metres; null while loading */
  h: Float32Array | null;
  p?: Promise<void>;
}
export const Dem = {
  T: new Map<number, Tile>(),
  url: (z: number, x: number, y: number) =>
    `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`,
  key: (z: number, x: number, y: number) => z * 1e14 + x * 1e7 + y,
  load(z: number, x: number, y: number): Promise<void> {
    const n = 2 ** z;
    x = ((x % n) + n) % n;
    const k = this.key(z, x, y);
    const e = this.T.get(k);
    if (e) return e.p ?? Promise.resolve();
    if (y < 0 || y >= n) return Promise.resolve();
    const tile: Tile = { h: null };
    this.T.set(k, tile);
    tile.p = (async () => {
      for (let tr = 0; tr < 3; tr++)
        try {
          const r = await fetch(this.url(z, x, y));
          if (!r.ok) throw 0;
          const im = await createImageBitmap(await r.blob(), {
              colorSpaceConversion: "none",
              premultiplyAlpha: "none",
            }),
            c = new OffscreenCanvas(256, 256).getContext("2d", { willReadFrequently: true })!;
          c.drawImage(im, 0, 0);
          const d = c.getImageData(0, 0, 256, 256).data,
            h = new Float32Array(65536);
          for (let i = 0, j = 0; i < 65536; i++, j += 4) h[i] = d[j] * 256 + d[j + 1] + d[j + 2] / 256 - 32768;
          tile.h = h;
          return;
        } catch (_) {
          await sleep(300 * (tr + 1));
        }
    })();
    return tile.p;
  },
  px(z: number, X: number, Y: number): number | null {
    const n = 2 ** z,
      x = Math.floor(X / 256),
      y = Math.floor(Y / 256),
      e = this.T.get(this.key(z, ((x % n) + n) % n, y));
    return e && e.h ? e.h[(Y - y * 256) * 256 + X - x * 256] : null;
  },
  at(z: number, u: number, v: number): number | null {
    // bilinear height at mercator u,v; null when that tile is not loaded
    const s = 256 * 2 ** z,
      X = u * s - 0.5,
      Y = v * s - 0.5,
      x = Math.floor(X),
      y = Math.floor(Y),
      a = this.px(z, x, y),
      b = this.px(z, x + 1, y),
      c = this.px(z, x, y + 1),
      d = this.px(z, x + 1, y + 1);
    if (a === null || b === null || c === null || d === null) return a;
    const p = X - x,
      q = Y - y;
    return (a * (1 - p) + b * p) * (1 - q) + (c * (1 - p) + d * p) * q;
  },
  async along(z: number, P: XY[]) {
    const S = new Set<string>(),
      n = 2 ** z;
    for (const [u, v] of P)
      for (const e of [-0.02, 0.02])
        S.add(Math.floor(u * n + e) + "/" + Math.floor(v * n + e)).add(
          Math.floor(u * n + e) + "/" + Math.floor(v * n - e),
        );
    await pool([...S], 10, (k) => {
      const [x, y] = k.split("/");
      return this.load(z, +x, +y);
    });
  },
  async box(z: number, u0: number, v0: number, u1: number, v1: number) {
    const n = 2 ** z,
      L: XY[] = [];
    for (let x = Math.floor(u0 * n); x <= Math.floor(u1 * n); x++)
      for (let y = Math.max(0, Math.floor(v0 * n)); y <= Math.min(n - 1, Math.floor(v1 * n)); y++) L.push([x, y]);
    await pool(L, 10, ([x, y]) => this.load(z, x, y));
  },
};
export function finest(u: number, v: number) {
  // height from the most detailed tile there is
  for (let z = 14; z > 1; z--) {
    const a = Dem.at(z, u, v);
    if (a !== null) return a;
  }
  return 0;
}
