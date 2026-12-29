// Answers for all map services, so the tests need no internet and do not load the public servers.
import zlib from "node:zlib";
import type { BrowserContext } from "playwright-core";
import type { LngLat } from "../src/ts/types.ts";

function png(r: number, g: number, b: number, size = 256) {
  const row = Buffer.alloc(1 + size * 3);
  for (let i = 0; i < size; i++) row.set([r, g, b], 1 + i * 3);
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]),
      out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(zlib.crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", head),
    chunk("IDAT", zlib.deflateSync(Buffer.concat(Array<Buffer>(size).fill(row)))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const GROUND = png(94, 118, 82),
  HEIGHT = png(129, 44, 0); // terrarium code of 300 m

// a gently curved line, so it differs from a straight one
function road(a: LngLat, b: LngLat): LngLat[] {
  return Array.from({ length: 41 }, (_, i) => {
    const f = i / 40,
      s = Math.sin(f * Math.PI) * 0.12;
    return [a[0] + (b[0] - a[0]) * f - (b[1] - a[1]) * s, a[1] + (b[1] - a[1]) * f + (b[0] - a[0]) * s];
  });
}

export async function mockServices(context: BrowserContext) {
  await context.route(/^https?:/, (route) => {
    const url = decodeURIComponent(route.request().url()),
      headers = { "access-control-allow-origin": "*" },
      json = (o: unknown) => route.fulfill({ headers, contentType: "application/json", body: JSON.stringify(o) }),
      image = (body: Buffer) => route.fulfill({ headers, contentType: "image/png", body }),
      pair = (s: string) => s.split(",").map(Number) as LngLat;
    if (url.includes("routing.openstreetmap.de")) {
      const [a, b] = url
        .match(/driving\/([^?]+)/)![1]
        .split(";")
        .map(pair);
      const coordinates = road(a, b);
      return json({
        code: "Ok",
        routes: [{ geometry: { type: "LineString", coordinates } }],
        waypoints: [
          { location: a, distance: 0 },
          { location: b, distance: 0 },
        ],
      });
    }
    if (url.includes("brouter.de")) {
      const [a, b] = url
        .match(/lonlats=([^&]+)/)![1]
        .split("|")
        .map(pair);
      return json({ features: [{ geometry: { type: "LineString", coordinates: road(a, b) } }] });
    }
    if (url.endsWith("/styles/liberty")) return json({ version: 8, sources: {}, layers: [] });
    if (url.endsWith("openfreemap.org/planet"))
      return json({ tilejson: "3.0.0", tiles: ["https://tiles.openfreemap.org/planet/{z}/{x}/{y}.pbf"], maxzoom: 14 });
    if (url.endsWith(".pbf")) return route.fulfill({ headers, contentType: "application/x-protobuf", body: "" });
    if (url.includes("/terrarium/")) return image(HEIGHT);
    if (/\/\d+\/\d+\/\d+(\.\w+)?$/.test(url)) return image(GROUND);
    return route.abort();
  });
}
