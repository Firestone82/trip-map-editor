import ICONS from "virtual:icons";
import { lang, locale, t } from "./i18n.js";

/* ---------- shared helpers: geometry, network, heights, routing ---------- */
const $ = (id) => document.getElementById(id),
  RAD = Math.PI / 180,
  EARTH = 40075016.686;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v)),
  lerp = (a, b, t) => a + (b - a) * t,
  ss = (t, a, b) => {
    const u = clamp((t - a) / (b - a || 1e-9), 0, 1);
    return u * u * (3 - 2 * u);
  },
  smoother = (u) => {
    u = clamp(u, 0, 1);
    return u * u * u * (u * (6 * u - 15) + 10);
  };
const mx = (lng) => (lng + 180) / 360,
  my = (lat) => 0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2)) / (2 * Math.PI),
  lngOf = (x) => x * 360 - 180,
  latOf = (y) => (2 * Math.atan(Math.exp((0.5 - y) * 2 * Math.PI)) - Math.PI / 2) / RAD;
const dist = (a, b) => {
  const p = ((b[1] - a[1]) * RAD) / 2,
    q = ((b[0] - a[0]) * RAD) / 2,
    h = Math.sin(p) ** 2 + Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.sin(q) ** 2;
  return 12742.0176 * Math.asin(Math.min(1, Math.sqrt(h)));
}; // km
const lineKm = (g) => {
  let d = 0;
  for (let i = 1; i < g.length; i++) d += dist(g[i - 1], g[i]);
  return d;
};
const uid = () => Math.random().toString(36).slice(2, 9),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const icon = (n) => {
  const i = ICONS[n];
  return `<svg class="i" viewBox="0 0 ${i[0]} ${i[1]}" aria-hidden="true"><path d="${i[2]}"/></svg>`;
};
const kmText = (k) =>
  k < 10
    ? k.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
    : Math.round(k).toLocaleString(locale);
const timeText = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

// w = how much film time a km gets, osrm/brouter = routing profile, c = colour of the vehicle and its path
const MODES = {
  car: { n: "Auto", hud: "autem", c: "#d7263d", ic: "car-side", w: 1, osrm: "car", brouter: "car-fast" },
  moto: { n: "Motorka", hud: "na motorce", c: "#f28c00", ic: "motorcycle", w: 1.15, osrm: "car", brouter: "car-fast" },
  bus: { n: "Autobus", hud: "autobusem", c: "#8a5a2b", ic: "bus", w: 1, osrm: "car", brouter: "car-fast" },
  bike: { n: "Kolo", hud: "na kole", c: "#c2187a", ic: "bicycle", w: 1.5, osrm: "bike", brouter: "trekking" },
  walk: {
    n: "Pěšky",
    hud: "pěšky",
    c: "#1a8054",
    ic: "person-hiking",
    w: 2.1,
    osrm: "foot",
    brouter: "hiking-mountain",
  },
  train: { n: "Vlak", hud: "vlakem", c: "#33404a", ic: "train", w: 1.05, brouter: "rail" },
  cable: { n: "Lanovka", hud: "lanovkou", c: "#1c54b0", ic: "cable-car", w: 2 },
  boat: { n: "Loď", hud: "lodí", c: "#0aa3b5", ic: "ship", w: 1.6, brouter: "river" },
  plane: { n: "Letadlo", hud: "letadlem", c: "#6b3fa0", ic: "plane", w: 0.5 },
};
const RED = "#d7263d",
  colorOf = (m, set) => ((set && set.col) || {})[m] || MODES[m].c,
  light = (h) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    return r * 0.3 + g * 0.59 + b * 0.11 > 165;
  };
const STOP_ICONS = [
  "location-dot",
  "house",
  "flag-checkered",
  "mountain",
  "utensils",
  "camera",
  "church",
  "chess-rook",
  "bed",
  "beer-mug-empty",
  "water",
  "person-swimming",
  "tree",
  "landmark",
  "star",
  "square-parking",
  "motorcycle",
  "train",
  "cable-car",
  "bus",
  "ship",
  "plane",
  "bicycle",
  "person-hiking",
  "music",
];

async function getJson(url, ms = 20000) {
  const c = new AbortController(),
    t = setTimeout(() => c.abort(), ms);
  try {
    const r = await fetch(url, { signal: c.signal });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

/* ---------- routing: one leg from a to b, returns [[lng,lat],...] or throws ---------- */
const Router = {
  busy: 0,
  wait: [],
  async slot(f) {
    if (this.busy >= 3) await new Promise((r) => this.wait.push(r));
    this.busy++;
    try {
      return await f();
    } finally {
      this.busy--;
      const n = this.wait.shift();
      if (n) n();
    }
  },
  async osrm(p, a, b) {
    const j = await getJson(
      `https://routing.openstreetmap.de/routed-${p}/route/v1/driving/${a[0].toFixed(6)},${a[1].toFixed(6)};${b[0].toFixed(6)},${b[1].toFixed(6)}?overview=full&geometries=geojson&continue_straight=false`,
    );
    if (!j.routes || !j.routes.length) throw new Error("no route");
    return j.routes[0].geometry.coordinates;
  },
  async brouter(p, a, b) {
    const j = await getJson(
      `https://brouter.de/brouter?lonlats=${a[0].toFixed(6)},${a[1].toFixed(6)}%7C${b[0].toFixed(6)},${b[1].toFixed(6)}&profile=${p}&alternativeidx=0&format=geojson`,
      60000,
    );
    return j.features[0].geometry.coordinates.map((c) => [c[0], c[1]]);
  },
  route(mode, a, b) {
    const m = MODES[mode],
      E = ["osrm", "brouter"].filter((k) => m[k]);
    return this.slot(async () => {
      let err;
      for (const k of [...E, E[0]]) {
        try {
          return await this[k](m[k], a, b);
        } catch (e) {
          err = e;
          await sleep(400);
        }
      }
      throw err;
    });
  },
};

/* ---------- drawn map: free vector map OpenFreeMap, names in Czech where they exist ---------- */
const Drawn = {
  p: null,
  get() {
    return (
      this.p ||
      (this.p = getJson("https://tiles.openfreemap.org/styles/liberty", 12000).catch((e) => {
        this.p = null;
        throw e;
      }))
    );
  },
  layers(j, names) {
    return j.layers
      .filter((l) => l.type !== "fill-extrusion" && (names || l.type !== "symbol"))
      .map((l) => {
        const o = { ...l, id: "m-" + l.id, layout: { ...l.layout } },
          t = o.layout["text-field"];
        if (t && JSON.stringify(t).includes("name:latin"))
          o.layout["text-field"] = ["coalesce", ["get", "name:" + lang], ["get", "name:latin"], ["get", "name"]];
        return o;
      });
  },
};

/* ---------- heights from open elevation tiles (terrarium coding) ---------- */
const Dem = {
  T: new Map(),
  url: (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`,
  key: (z, x, y) => z * 1e14 + x * 1e7 + y,
  load(z, x, y) {
    const n = 2 ** z;
    x = ((x % n) + n) % n;
    const k = this.key(z, x, y);
    let e = this.T.get(k);
    if (e) return e.p;
    if (y < 0 || y >= n) return Promise.resolve();
    e = { h: null };
    this.T.set(k, e);
    e.p = (async () => {
      for (let tr = 0; tr < 3; tr++)
        try {
          const r = await fetch(this.url(z, x, y));
          if (!r.ok) throw 0;
          const im = await createImageBitmap(await r.blob(), {
              colorSpaceConversion: "none",
              premultiplyAlpha: "none",
            }),
            c = new OffscreenCanvas(256, 256).getContext("2d", { willReadFrequently: true });
          c.drawImage(im, 0, 0);
          const d = c.getImageData(0, 0, 256, 256).data,
            h = new Float32Array(65536);
          for (let i = 0, j = 0; i < 65536; i++, j += 4) h[i] = d[j] * 256 + d[j + 1] + d[j + 2] / 256 - 32768;
          e.h = h;
          return;
        } catch (_) {
          await sleep(300 * (tr + 1));
        }
    })();
    return e.p;
  },
  px(z, X, Y) {
    const n = 2 ** z,
      x = Math.floor(X / 256),
      y = Math.floor(Y / 256),
      e = this.T.get(this.key(z, ((x % n) + n) % n, y));
    return e && e.h ? e.h[(Y - y * 256) * 256 + X - x * 256] : null;
  },
  at(z, u, v) {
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
  async along(z, P) {
    const S = new Set(),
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
  async box(z, u0, v0, u1, v1) {
    const n = 2 ** z,
      L = [];
    for (let x = Math.floor(u0 * n); x <= Math.floor(u1 * n); x++)
      for (let y = Math.max(0, Math.floor(v0 * n)); y <= Math.min(n - 1, Math.floor(v1 * n)); y++) L.push([x, y]);
    await pool(L, 10, ([x, y]) => this.load(z, x, y));
  },
};
async function pool(L, n, f) {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, L.length) }, async () => {
      while (i < L.length) await f(L[i++]);
    }),
  );
}

function gauss(a, sg) {
  // smoothing with held ends
  if (sg < 0.3) return Float64Array.from(a);
  const r = Math.ceil(sg * 3),
    k = [];
  let s = 0;
  for (let i = -r; i <= r; i++) {
    k.push(Math.exp((-i * i) / (2 * sg * sg)));
    s += k[k.length - 1];
  }
  const n = a.length,
    o = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let v = 0;
    for (let j = -r; j <= r; j++) v += k[j + r] * a[clamp(i + j, 0, n - 1)];
    o[i] = v / s;
  }
  return o;
}
function simplify(p, eps) {
  // Douglas-Peucker, eps in km
  if (p.length < 3) return p;
  const keep = new Uint8Array(p.length);
  keep[0] = keep[p.length - 1] = 1;
  const st = [[0, p.length - 1]],
    kx = Math.cos(p[0][1] * RAD);
  while (st.length) {
    const [a, b] = st.pop();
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
function nearestOn(g, q) {
  // closest place on a line
  const kx = Math.cos(q[1] * RAD);
  let best = { d: Infinity };
  for (let i = 0; i < g.length - 1; i++) {
    const ax = g[i][0] * kx,
      ay = g[i][1],
      bx = g[i + 1][0] * kx - ax,
      by = g[i + 1][1] - ay,
      l = bx * bx + by * by,
      t = l ? clamp(((q[0] * kx - ax) * bx + (q[1] - ay) * by) / l, 0, 1) : 0,
      ll = [(ax + bx * t) / kx, ay + by * t],
      d = dist(ll, q);
    if (d < best.d) best = { i, t, ll, d };
  }
  return best;
}
/* messages */
let toastT = 0;
function toast(s, o = {}) {
  const t = $("toast"),
    b = t.querySelector("button");
  clearTimeout(toastT);
  t.hidden = false;
  t.className = o.bad ? "bad" : "";
  t.querySelector("span").textContent = s;
  b.hidden = !o.act;
  if (o.act) {
    b.textContent = o.act;
    b.onclick = () => {
      t.hidden = true;
      o.fn();
    };
  }
  toastT = setTimeout(() => (t.hidden = true), o.ms || (o.act ? 9000 : 4500));
}
function ask(h, p, L) {
  return new Promise((r) => {
    const d = $("dlg"),
      R = d.querySelector(".row");
    d.querySelector("h2").textContent = h;
    d.querySelector("p").textContent = p;
    d.querySelector("progress").hidden = true;
    R.innerHTML = "";
    L.forEach(([v, n]) => {
      const b = document.createElement("button");
      b.className = "btn";
      b.textContent = n;
      b.onclick = () => {
        d.close();
        r(v);
      };
      R.append(b);
    });
    d.oncancel = () => r(null);
    d.showModal();
  });
}
function download(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
const fileName = (s) =>
  (s || t("Trasa"))
    .normalize("NFC")
    .replace(/[^\p{L}\p{N} ._-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80) || t("Trasa");

export {
  $,
  Dem,
  Drawn,
  EARTH,
  MODES,
  RAD,
  RED,
  Router,
  STOP_ICONS,
  ask,
  clamp,
  colorOf,
  dist,
  download,
  esc,
  fileName,
  gauss,
  getJson,
  icon,
  kmText,
  latOf,
  lerp,
  light,
  lineKm,
  lngOf,
  mx,
  my,
  nearestOn,
  pool,
  simplify,
  sleep,
  smoother,
  ss,
  timeText,
  toast,
  uid,
};
