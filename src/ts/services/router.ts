import type { LngLat, Mode } from "../types.ts";
import { getJson, sleep } from "../core/async.ts";
import { MODES } from "../core/transport.ts";

/* ---------- routing: one leg from a to b, returns [[lng,lat],...] or throws ---------- */
export const Router = {
  busy: 0,
  wait: [] as (() => void)[],
  async slot<T>(f: () => Promise<T>): Promise<T> {
    if (this.busy >= 3) await new Promise<void>((r) => this.wait.push(r));
    this.busy++;
    try {
      return await f();
    } finally {
      this.busy--;
      const n = this.wait.shift();
      if (n) n();
    }
  },
  async osrm(p: string, a: LngLat, b: LngLat) {
    const j = await getJson<{ routes?: { geometry: { coordinates: LngLat[] } }[] }>(
      `https://routing.openstreetmap.de/routed-${p}/route/v1/driving/${a[0].toFixed(6)},${a[1].toFixed(6)};${b[0].toFixed(6)},${b[1].toFixed(6)}?overview=full&geometries=geojson&continue_straight=false`,
    );
    if (!j.routes || !j.routes.length) throw new Error("no route");
    return j.routes[0].geometry.coordinates;
  },
  async brouter(p: string, a: LngLat, b: LngLat) {
    const j = await getJson<{ features: { geometry: { coordinates: number[][] } }[] }>(
      `https://brouter.de/brouter?lonlats=${a[0].toFixed(6)},${a[1].toFixed(6)}%7C${b[0].toFixed(6)},${b[1].toFixed(6)}&profile=${p}&alternativeidx=0&format=geojson`,
      60000,
    );
    return j.features[0].geometry.coordinates.map((c): LngLat => [c[0], c[1]]);
  },
  route(mode: Mode, a: LngLat, b: LngLat) {
    const m = MODES[mode],
      E = (["osrm", "brouter"] as const).filter((k) => m[k]);
    return this.slot(async () => {
      let err: unknown;
      for (const k of [...E, E[0]]) {
        try {
          return await this[k](m[k]!, a, b);
        } catch (e) {
          err = e;
          await sleep(400);
        }
      }
      throw err;
    });
  },
};
