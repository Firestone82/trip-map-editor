import maplibregl from "maplibre-gl/dist/maplibre-gl.js";
import { P, film, setTrip, ui } from "./state.js";
import { UserError, lang, t } from "./i18n.js";
import {
  $,
  Drawn,
  MODES,
  Router,
  STOP_ICONS,
  ask,
  clamp,
  colorOf,
  dist,
  esc,
  getJson,
  icon,
  kmText,
  lineKm,
  mx,
  my,
  nearestOn,
  simplify,
  toast,
  uid,
} from "./core.js";
import { showTab } from "./main.js";

/* ---------- editing the trip ---------- */
const STORE = "mapa-a-trasa-1";
let undoS = [],
  redoS = [],
  popup = null,
  marks = [];
const newLeg = (mode, o = {}) => ({ id: uid(), mode, g: null, st: "wait", km: 0, ...o });
const newPt = (ll, o = {}) => ({
  id: uid(),
  ll: [+ll[0].toFixed(6), +ll[1].toFixed(6)],
  stop: false,
  name: "",
  ic: "location-dot",
  pause: null,
  ...o,
});
const routed = (l) => !l.free && !l.track && (MODES[l.mode].osrm || MODES[l.mode].brouter);
const setGeom = (l, g, st = "ok") => {
  l.g = g;
  l.km = lineKm(g);
  l.st = st;
};

function remember() {
  $("toast").hidden = true;
  undoS.push(JSON.stringify(P));
  if (undoS.length > 100) undoS.shift();
  redoS = [];
}
function travel(from, to) {
  if (!from.length) return;
  $("toast").hidden = true;
  to.push(JSON.stringify(P));
  const set = P.set;
  setTrip({ ...JSON.parse(from.pop()), set });
  ui.sel = null;
  closePop();
  $("name").value = P.name;
  refresh();
  P.legs.forEach((l) => l.st === "wait" && solve(l));
}
function store() {
  try {
    localStorage.setItem(STORE, JSON.stringify({ ...P, mode: ui.mode }));
  } catch (_) {}
}

function bend(g, atEnd, ll) {
  // move one end of a drawn or recorded line, the rest follows like a rubber band
  const q = atEnd ? g.slice().reverse() : g,
    d = [0];
  for (let i = 1; i < q.length; i++) d.push(d[i - 1] + dist(q[i - 1], q[i]));
  const L = Math.min(d[d.length - 1], 1) || 1,
    a = ll[0] - q[0][0],
    b = ll[1] - q[0][1],
    o = q.map((c, i) => {
      const w = Math.max(0, 1 - d[i] / L);
      return [c[0] + a * w, c[1] + b * w];
    });
  return atEnd ? o.reverse() : o;
}
async function solve(l) {
  // find the way for one leg
  const at = () => P.legs.findIndex((x) => x.id === l.id);
  let k = at();
  if (k < 0) return;
  const A = P.pts[k],
    B = P.pts[k + 1];
  if (l.track) {
    if (dist(l.g[0], A.ll) > 0.001) l.g = bend(l.g, false, A.ll);
    if (dist(l.g[l.g.length - 1], B.ll) > 0.001) l.g = bend(l.g, true, B.ll);
    setGeom(l, l.g);
    return drawTrip();
  }
  if (!routed(l)) {
    setGeom(l, [A.ll, B.ll]);
    return refresh();
  }
  const tok = (l.tok = uid());
  l.st = "wait";
  l.g = [A.ll, B.ll];
  l.km = dist(A.ll, B.ll);
  drawTrip();
  try {
    const g = (await Router.route(l.mode, A.ll, B.ll)).map((c) => [+c[0].toFixed(6), +c[1].toFixed(6)]);
    l = P.legs[(k = at())];
    if (!l || l.tok !== tok) return;
    const a = P.pts[k],
      b = P.pts[k + 1],
      da = dist(a.ll, g[0]),
      db = dist(b.ll, g[g.length - 1]),
      D = dist(a.ll, b.ll);
    if (Math.max(da, db) > 2 && Math.max(da, db) > D * 0.25) throw new Error("too far from a way");
    const fixed = (j) => {
      const n = P.legs[j];
      return n && n.st === "ok";
    }; // a neighbour already ends in this point: keep it there
    if (da < 0.15 && !fixed(k - 1)) a.ll = g[0];
    else if (da > 0.004) g.unshift(a.ll);
    if (db < 0.15 && !fixed(k + 1)) b.ll = g[g.length - 1];
    else if (db > 0.004) g.push(b.ll);
    setGeom(l, g);
  } catch (e) {
    l = P.legs[(k = at())];
    if (!l || l.tok !== tok) return;
    setGeom(l, [P.pts[k].ll, P.pts[k + 1].ll], "fail");
    toast(
      navigator.onLine === false
        ? t("Bez internetu cestu nenajdu. Úsek je zatím rovně.")
        : t("{m}: cestu se tu nepodařilo najít, úsek je zatím rovně.", { m: t(MODES[l.mode].n) }),
      { bad: true, act: t("Zkusit znovu"), fn: () => P.legs.filter((x) => x.st === "fail").forEach(solve) },
    );
  }
  refresh();
}
function addPoint(ll, o = {}, free = false) {
  remember();
  const q = newPt(ll, o);
  if (!P.pts.length) q.stop = true;
  P.pts.push(q);
  $("start").hidden = true;
  if (P.pts.length > 1) {
    const l = newLeg(ui.mode, { free });
    P.legs.push(l);
    refresh();
    solve(l);
  } else refresh();
  return P.pts.length - 1;
}
function insertAt(k, ll, o = {}) {
  // new point on leg k, the way stays as it is
  remember();
  const l = P.legs[k],
    n = nearestOn(l.g, ll),
    q = newPt(n.ll, o),
    a = [...l.g.slice(0, n.i + 1), q.ll],
    b = [q.ll, ...l.g.slice(n.i + 1)];
  const mk = (g) => {
    const x = newLeg(l.mode, { free: l.free, track: l.track });
    setGeom(x, g);
    return x;
  };
  P.pts.splice(k + 1, 0, q);
  P.legs.splice(k, 1, mk(a), mk(b));
  refresh();
  return k + 1;
}
function movePoint(i, ll) {
  P.pts[i].ll = [+ll[0].toFixed(6), +ll[1].toFixed(6)];
  const L = [P.legs[i - 1], P.legs[i]].filter(Boolean);
  L.forEach((l) => {
    if (!l.track) l.st = "wait";
  });
  L.forEach(solve);
  refresh();
}
function removePoint(i) {
  remember();
  closePop();
  const q = P.pts[i],
    a = P.legs[i - 1],
    b = P.legs[i];
  P.pts.splice(i, 1);
  if (a && b) {
    const keep = a.st === "ok" && b.st === "ok" && a.mode === b.mode && (q.stop || a.track || b.track),
      l = newLeg(a.mode, { free: a.free && b.free, track: keep && (a.track || b.track) });
    P.legs.splice(i - 1, 2, l);
    if (keep) setGeom(l, [...a.g, ...b.g.slice(1)]);
    refresh();
    if (!keep) solve(l);
  } else {
    P.legs.splice(a ? i - 1 : 0, 1);
    if (i === 0 && P.pts[0]) P.pts[0].stop = true;
    refresh();
  }
}
function sections() {
  // points worth a line in the list and the legs between them
  const L = [],
    n = P.pts.length;
  for (let i = 0; i < n; i++) {
    const a = P.legs[i - 1],
      b = P.legs[i];
    if (i === 0 || i === n - 1 || P.pts[i].stop || (a && b && a.mode !== b.mode)) L.push(i);
  }
  return L;
}
function setMode(i, j, m) {
  remember();
  for (let k = i; k < j; k++) {
    const l = P.legs[k];
    l.mode = m;
    if (!l.track) {
      l.free = false;
      l.st = "wait";
    }
  }
  const T = P.legs.slice(i, j).filter((l) => !l.track);
  T.forEach(solve);
  refresh();
}

/* ---------- list ---------- */
function refresh() {
  drawTrip();
  drawList();
  drawMarks();
  store();
  $("undo").disabled = !undoS.length;
  $("redo").disabled = !redoS.length;
  $("clear").disabled = !P.pts.length;
  $("go").disabled = P.legs.length < 1;
  $("tabFilm").disabled = P.legs.length < 1;
  $("hint").hidden = P.pts.length > 2;
  film.stale = true;
}
const stopName = (i) => t(i === 0 ? "Začátek" : i === P.pts.length - 1 ? "Cíl" : "Zastávka"),
  label = (i) => P.pts[i].name || stopName(i);
function drawList() {
  const ol = $("trip"),
    S = sections();
  ol.innerHTML = "";
  S.forEach((i, s) => {
    const q = P.pts[i],
      li = document.createElement("li");
    li.className = "stop";
    const ph = stopName(i);
    li.innerHTML = `<button class="ic" aria-label="${t("Značka a pauza")}">${icon(q.ic)}</button><input type="text" value="${esc(q.name)}" placeholder="${ph}" aria-label="${t("{a}: název", { a: ph })}" autocomplete="off" spellcheck="false"><button class="x" aria-label="${t("Smazat bod")}" title="${t("Smazat")}">${icon("xmark")}</button>`;
    li.querySelector(".ic").onclick = () => {
      map.easeTo({ center: q.ll });
      openPop(i);
    };
    li.querySelector(".x").onclick = () => removePoint(i);
    const inp = li.querySelector("input");
    inp.onfocus = () => (inp.dataset.o = q.name);
    inp.oninput = () => {
      rename(i, inp.value);
    };
    ol.append(li);
    if (s < S.length - 1) {
      const j = S[s + 1],
        L = P.legs.slice(i, j),
        m = L[0].mode,
        km = L.reduce((a, l) => a + l.km, 0),
        bad = L.some((l) => l.st === "fail"),
        w = L.some((l) => l.st === "wait"),
        d = document.createElement("li");
      d.className = "leg" + (bad ? " bad" : "") + (ui.sel === P.pts[i].id ? " sel" : "");
      d.style.setProperty("--c", colorOf(m, P.set));
      d.onclick = (e) => {
        if (e.target.tagName !== "SELECT") choose(i, true);
      };
      d.oncontextmenu = (e) => {
        e.preventDefault();
        partMenu(i, j, null, e.clientX, e.clientY);
      };
      d.innerHTML = `<span class="mark"></span><select aria-label="${t("Doprava")}">${Object.entries(MODES)
        .map(([k, v]) => `<option value="${k}"${k === m ? " selected" : ""}>${t(v.n)}</option>`)
        .join(
          "",
        )}</select><span class="km">${w ? t("hledám cestu…") : bad ? t("nenalezeno, rovně") : kmText(km) + " km"}</span>`;
      d.querySelector("select").onchange = (e) => setMode(i, j, e.target.value);
      ol.append(d);
    }
  });
  const T = P.legs.reduce((a, l) => a + l.km, 0);
  $("sum").hidden = !P.legs.length;
  $("km").textContent = kmText(T);
}
let renT = 0;
function rename(i, v) {
  const q = P.pts[i];
  if (!renT || renT !== q.id) {
    remember();
    renT = q.id;
  }
  q.name = v;
  if (v) q.stop = true;
  drawMarks();
  store();
  film.stale = true;
}

/* ---------- map ---------- */
const raster = (tiles, o = {}) => ({ type: "raster", tiles: [tiles], tileSize: 256, maxzoom: 19, ...o }),
  ARC = "https://server.arcgisonline.com/ArcGIS/rest/services/";
const OSM = '© <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a>';
const map = new maplibregl.Map({
  container: "map",
  center: [15.4, 49.8],
  zoom: 6.6,
  maxZoom: 18.5,
  maxPitch: 0,
  dragRotate: false,
  pitchWithRotate: false,
  touchPitch: false,
  attributionControl: { compact: true },
  locale: { "NavigationControl.ZoomIn": t("Přiblížit"), "NavigationControl.ZoomOut": t("Oddálit") },
  style: {
    version: 8,
    sources: {
      topo: raster("https://a.tile.opentopomap.org/{z}/{x}/{y}.png", {
        maxzoom: 17,
        attribution: OSM + ', <a href="https://opentopomap.org" target="_blank">OpenTopoMap</a>',
      }),
      air: raster(ARC + "World_Imagery/MapServer/tile/{z}/{y}/{x}", {
        maxzoom: 18,
        attribution: "Esri, Maxar, Earthstar Geographics",
      }),
      airl: raster(ARC + "Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}", { maxzoom: 18 }),
      hike: raster("https://tile.waymarkedtrails.org/hiking/{z}/{x}/{y}.png", {
        maxzoom: 18,
        attribution: '<a href="https://waymarkedtrails.org" target="_blank">Waymarked Trails</a>',
      }),
      cyc: raster("https://tile.waymarkedtrails.org/cycling/{z}/{x}/{y}.png", { maxzoom: 18 }),
      trip: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
      ghost: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
    },
    layers: [
      { id: "bg", type: "background", paint: { "background-color": "#dfe6e8" } },
      ...["topo", "air", "airl", "hike", "cyc"].map((id) => ({
        id,
        type: "raster",
        source: id,
        layout: { visibility: "none" },
        paint: id === "hike" || id === "cyc" ? { "raster-opacity": 0.75 } : {},
      })),
      {
        id: "sel",
        type: "line",
        source: "trip",
        filter: ["==", ["get", "sel"], 1],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#1c2a33", "line-width": 13 },
      },
      {
        id: "case",
        type: "line",
        source: "trip",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#fff", "line-width": 6.5 },
      },
      {
        id: "core",
        type: "line",
        source: "trip",
        filter: ["==", ["get", "st"], "ok"],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": ["get", "c"], "line-width": 3.5 },
      },
      {
        id: "wait",
        type: "line",
        source: "trip",
        filter: ["!=", ["get", "st"], "ok"],
        paint: { "line-color": ["get", "c"], "line-width": 3, "line-dasharray": [1.5, 1.5] },
      },
      {
        id: "ghost",
        type: "line",
        source: "ghost",
        paint: { "line-color": "#1c2a33", "line-width": 3, "line-dasharray": [2, 1.5] },
      },
    ],
  },
});
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-left");
map.doubleClickZoom.disable();
map.boxZoom.disable();
map.keyboard.disableRotation();
map.touchZoomRotate.disableRotation();
const FC = (f) => ({ type: "FeatureCollection", features: f }),
  LS = (g, p = {}) => ({ type: "Feature", properties: p, geometry: { type: "LineString", coordinates: g } });
function drawTrip() {
  const s = map.getSource("trip"),
    [a, b] = chosen();
  if (s)
    s.setData(
      FC(
        P.legs.map((l, k) =>
          LS(l.g || [P.pts[k].ll, P.pts[k + 1].ll], {
            k,
            st: l.st,
            c: colorOf(l.mode, P.set),
            sel: k >= a && k < b ? 1 : 0,
          }),
        ),
      ),
    );
}
/* the chosen part: marked on the map and in the list */
function chosen() {
  const S = sections(),
    s = S.findIndex((i) => P.pts[i].id === ui.sel);
  return s < 0 || s >= S.length - 1 ? [-1, -1] : [S[s], S[s + 1]];
}
function partOf(k) {
  const S = sections();
  let s = 0;
  while (s < S.length - 2 && S[s + 1] <= k) s++;
  return [S[s], S[s + 1]];
} // from and to point of the part that holds leg k
function choose(i, zoom) {
  ui.sel = i < 0 ? null : P.pts[i].id;
  drawTrip();
  drawList();
  if (i < 0) return;
  const li = $("trip").querySelector(".leg.sel");
  if (li) li.scrollIntoView({ block: "center", behavior: "smooth" });
  if (zoom) {
    const [a, b] = chosen(),
      B = new maplibregl.LngLatBounds();
    P.legs.slice(a, b).forEach((l) => (l.g || []).forEach((c) => B.extend(c)));
    if (!B.isEmpty())
      map.fitBounds(B, { padding: { top: 150, bottom: 80, left: 90, right: 120 }, maxZoom: 15, duration: 700 });
  }
}
function deletePart(i, j) {
  // the end stop of the part goes away, the trip continues from where the part started
  remember();
  closePop();
  const n = P.pts.length - 1;
  ui.sel = null;
  if (j === n) {
    P.pts.splice(i + 1);
    P.legs.splice(i);
    refresh();
  } else if (i === 0) {
    P.pts.splice(0, j);
    P.legs.splice(0, j);
    P.pts[0].stop = true;
    refresh();
  } else {
    const l = newLeg(P.legs[j].mode);
    P.pts.splice(i + 1, j - i);
    P.legs.splice(i, j - i + 1, l);
    refresh();
    solve(l);
  }
  $("start").hidden = P.pts.length > 0;
  toast(t("Úsek je smazaný."), {
    act: t("Vrátit"),
    fn: () => {
      travel(undoS, redoS);
      $("start").hidden = P.pts.length > 0;
    },
  });
}
/* menu of the right mouse button */
function openMenu(title, L, x, y) {
  const m = $("menu");
  m.innerHTML = `<p>${esc(title)}</p>`;
  L.forEach(([ic, s, f]) => {
    const b = document.createElement("button");
    b.innerHTML = icon(ic) + `<span>${s}</span>`;
    b.onclick = () => {
      closeMenu();
      f();
    };
    m.append(b);
  });
  m.hidden = false;
  const r = m.getBoundingClientRect();
  m.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + "px";
  m.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + "px";
  m.querySelector("button").focus({ preventScroll: true });
}
function closeMenu() {
  $("menu").hidden = true;
}
addEventListener(
  "pointerdown",
  (e) => {
    if (!$("menu").contains(e.target)) closeMenu();
  },
  true,
);
addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    closeMenu();
    closePop();
  }
});
function partMenu(i, j, at, x, y) {
  closePop();
  choose(i, false);
  openMenu(
    `${label(i)} – ${label(j)}`,
    [
      ...(at ? [["plus", t("Přidat zastávku tady"), () => openPop(insertAt(at.k, at.ll, { stop: true }))]] : []),
      ["trash", t("Smazat tento úsek"), () => deletePart(i, j)],
    ],
    x,
    y,
  );
}
function pointMenu(i, x, y) {
  const q = P.pts[i],
    big = q.stop || i === 0 || i === P.pts.length - 1;
  closePop();
  openMenu(
    label(i),
    [
      [
        big ? "pen" : "location-dot",
        t(big ? "Upravit zastávku" : "Udělat z bodu zastávku"),
        () => {
          if (!big) {
            remember();
            q.stop = true;
            refresh();
          }
          openPop(i);
        },
      ],
      ["trash", t("Smazat bod"), () => removePoint(i)],
    ],
    x,
    y,
  );
}
let dragging = false;
function drawMarks() {
  if (dragging) return;
  marks.forEach((m) => m.remove());
  marks = P.pts.map((q, i) => {
    const big = q.stop || i === 0 || i === P.pts.length - 1,
      el = document.createElement("div");
    el.className = big ? "flag" : "via";
    if (big) el.innerHTML = icon(q.ic) + `<span>${esc(label(i))}</span>`;
    else {
      el.style.setProperty("--c", colorOf((P.legs[i] || P.legs[i - 1]).mode, P.set));
      el.title = t("Táhněte jinam, pravým tlačítkem ho smažete");
    }
    const m = new maplibregl.Marker({
      element: el,
      draggable: true,
      anchor: big ? "bottom" : "center",
      offset: big ? [0, -13] : [0, 0],
    })
      .setLngLat(q.ll)
      .addTo(map);
    let moved = 0;
    m.on("dragstart", () => {
      dragging = true;
      closePop();
    });
    m.on("drag", () => {
      const c = m.getLngLat().toArray(),
        L = [P.pts[i - 1], P.pts[i + 1]].filter(Boolean).map((n) => LS([n.ll, c]));
      map.getSource("ghost").setData(FC(L));
    });
    m.on("dragend", () => {
      dragging = false;
      moved = Date.now();
      map.getSource("ghost").setData(FC([]));
      remember();
      movePoint(i, m.getLngLat().toArray());
    });
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      if (Date.now() - moved > 250) openPop(i);
    });
    el.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      pointMenu(i, e.clientX, e.clientY);
    });
    el.addEventListener("dblclick", (e) => e.stopPropagation());
    return m;
  });
  flags = marks.filter((m) => m.getElement().classList.contains("flag"));
  const last = flags.length - 1,
    rank = (i) => (i === 0 ? 0 : i === last ? 1 : 2);
  flags = flags
    .map((m, i) => ({ m, el: m.getElement(), i, w: m.getElement().offsetWidth, h: m.getElement().offsetHeight }))
    .sort((a, b) => rank(a.i) - rank(b.i) || a.i - b.i);
  declutter();
}
// names must not cover each other: with little room only the icon or the dot stays, the name shows on hover
let flags = [];
function declutter() {
  const used = [];
  for (const f of flags) {
    const p = map.project(f.m.getLngLat()),
      box = (w) => [p.x - w / 2, p.y - 13 - f.h, p.x + w / 2, p.y],
      free = (r) => !used.some((q) => r[0] < q[2] + 4 && r[2] > q[0] - 4 && r[1] < q[3] + 2 && r[3] > q[1] - 2),
      whole = box(f.w),
      size = free(whole) ? "" : free(box(30)) ? "short" : "dot";
    f.el.classList.toggle("short", size === "short");
    f.el.classList.toggle("dot", size === "dot");
    if (size !== "dot") used.push(size ? box(30) : whole);
  }
}
function closePop() {
  if (popup) {
    const p = popup;
    popup = null;
    p.remove();
  }
}
function openPop(i) {
  closePop();
  const q = P.pts[i],
    d = document.createElement("div");
  d.className = "pop";
  d.innerHTML = `<label for="pn">${t("Název zastávky")}</label><input id="pn" type="text" value="${esc(q.name)}" autocomplete="off" spellcheck="false"><div class="icons">${STOP_ICONS.map((n) => `<button aria-label="${n}" data-n="${n}" aria-pressed="${n === q.ic}">${icon(n)}</button>`).join("")}</div><div class="p2"><label for="pp">${t("Čekat")}</label><input id="pp" type="number" min="0" max="20" step="0.5" value="${q.pause ?? ""}"><span>${t("s, prázdné = podle nastavení")}</span></div><div class="row"><button class="btn" id="pok">${t("Hotovo")}</button><button class="btn" id="pdel">${t("Smazat bod")}</button></div>`;
  popup = new maplibregl.Popup({
    offset: q.stop || i === 0 || i === P.pts.length - 1 ? [0, -46] : [0, -12],
    closeButton: false,
    maxWidth: "none",
    focusAfterOpen: false,
  })
    .setLngLat(q.ll)
    .setDOMContent(d)
    .addTo(map);
  const inp = d.querySelector("#pn");
  let rem = false;
  const once = () => {
    if (!rem) {
      remember();
      rem = true;
    }
  };
  inp.oninput = () => {
    once();
    q.name = inp.value;
    if (q.name) q.stop = true;
    drawMarks();
    drawList();
    store();
    film.stale = true;
  };
  inp.onkeydown = (e) => {
    if (e.key === "Enter") closePop();
  };
  d.querySelector("#pp").onchange = (e) => {
    once();
    q.pause = e.target.value === "" ? null : clamp(+e.target.value || 0, 0, 20);
    q.stop = true;
    refresh();
  };
  d.querySelectorAll(".icons button").forEach(
    (b) =>
      (b.onclick = () => {
        once();
        q.ic = b.dataset.n;
        q.stop = true;
        d.querySelectorAll(".icons button").forEach((x) => x.setAttribute("aria-pressed", x === b));
        refresh();
      }),
  );
  d.querySelector("#pok").onclick = closePop;
  d.querySelector("#pdel").onclick = () => removePoint(i);
  setTimeout(() => inp.focus({ preventScroll: true }), 60);
}
// legs under the pointer, the nearest first; counted from the route itself, so it also works before the map redraws
const flat = new WeakMap(); // route -> its points in map units
function linesAt(ll, px = 11) {
  const x = mx(ll[0]),
    y = my(ll[1]),
    size = px / (512 * 2 ** map.getZoom()),
    found = [];
  P.legs.forEach((l, k) => {
    if (!l.g || l.g.length < 2) return;
    let f = flat.get(l.g);
    if (!f) flat.set(l.g, (f = l.g.map((c) => [mx(c[0]), my(c[1])])));
    let best = size;
    for (let i = 1; i < f.length; i++) {
      const [ax, ay] = f[i - 1],
        [bx, by] = f[i];
      if (x < Math.min(ax, bx) - size || x > Math.max(ax, bx) + size) continue;
      if (y < Math.min(ay, by) - size || y > Math.max(ay, by) + size) continue;
      const dx = bx - ax,
        dy = by - ay,
        u = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
      best = Math.min(best, Math.hypot(x - ax - dx * u, y - ay - dy * u));
    }
    if (best < size) found.push({ k, d: best / size });
  });
  return found.sort((a, b) => a.d - b.d).map((o) => o.k);
}
// where more parts share one road, the chosen one goes first
function lineAt(e) {
  const L = linesAt(e.lngLat.toArray()),
    [a, b] = chosen();
  return L.find((k) => k >= a && k < b) ?? L[0] ?? -1;
}
// and a click goes through them one after another
function nextPart(e) {
  const L = [...new Set(linesAt(e.lngLat.toArray()).map((k) => partOf(k)[0]))].sort((a, b) => a - b),
    now = L.indexOf(chosen()[0]);
  return now < 0 ? partOf(lineAt(e))[0] : L[(now + 1) % L.length];
}
let pull = null,
  skip = 0;
map.on("mousemove", (e) => {
  if (pull) {
    if (!pull.on && Math.hypot(e.point.x - pull.x, e.point.y - pull.y) > 4) pull.on = true;
    if (pull.on) {
      const c = e.lngLat.toArray();
      map.getSource("ghost").setData(FC([LS([P.pts[pull.k].ll, c, P.pts[pull.k + 1].ll])]));
    }
    return;
  }
  map.getCanvasContainer().classList.toggle("online", lineAt(e) >= 0);
});
map.on("mousedown", (e) => {
  if (e.originalEvent.button) return;
  const k = lineAt(e);
  if (k >= 0) {
    e.preventDefault();
    pull = { k, x: e.point.x, y: e.point.y, on: false };
  }
});
addEventListener("mouseup", (e) => {
  if (!pull) return;
  const p = pull;
  pull = null;
  if (!p.on) return;
  skip = Date.now();
  map.getSource("ghost").setData(FC([]));
  const r = map.getCanvas().getBoundingClientRect(),
    ll = map.unproject([e.clientX - r.left, e.clientY - r.top]).toArray(),
    l = P.legs[p.k];
  const i = insertAt(p.k, ll);
  if (l.track) [i - 1, i].forEach((j) => (P.legs[j].track = false));
  movePoint(i, ll);
});
map.on("click", (e) => {
  if (Date.now() - skip < 300) return;
  if (popup) {
    closePop();
    return;
  }
  const k = lineAt(e);
  if (k >= 0) {
    choose(nextPart(e), false);
    return;
  }
  if (ui.sel) {
    choose(-1);
  }
  addPoint(e.lngLat.toArray(), {}, e.originalEvent.shiftKey);
});
map.on("contextmenu", (e) => {
  e.preventDefault();
  const k = lineAt(e);
  if (k < 0) return;
  const [i, j] = partOf(k);
  partMenu(i, j, { k, ll: e.lngLat.toArray() }, e.originalEvent.clientX, e.originalEvent.clientY);
});
map.on("zoom", declutter);
map.on("load", () => {
  drawTrip();
});
function fit() {
  if (!P.pts.length) return;
  const b = new maplibregl.LngLatBounds();
  P.pts.forEach((q) => b.extend(q.ll));
  P.legs.forEach((l) => (l.g || []).forEach((c) => b.extend(c)));
  map.fitBounds(b, { padding: { top: 150, bottom: 70, left: 80, right: 120 }, maxZoom: 14, duration: 600 });
}
function showBase() {
  for (const id of drawnIds) map.setLayoutProperty(id, "visibility", ui.base === "map" ? "visible" : "none");
  for (const id of ["topo", "air"]) map.setLayoutProperty(id, "visibility", id === ui.base ? "visible" : "none");
  map.setLayoutProperty("airl", "visibility", ui.base === "air" ? "visible" : "none");
  const t = $("trails").checked,
    h = ui.mode === "walk" || ui.mode === "cable";
  map.setLayoutProperty("hike", "visibility", t && h ? "visible" : "none");
  map.setLayoutProperty("cyc", "visibility", t && !h ? "visible" : "none");
  document.querySelectorAll("#bases button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.b === ui.base));
}
let drawnIds = [];
const ready = new Promise((r) => map.once("style.load", r));
async function addDrawn() {
  // without this map the editor falls back to the topographic one
  try {
    const j = await Drawn.get();
    map.setGlyphs(j.glyphs);
    map.setSprite(j.sprite);
    for (const k in j.sources) map.addSource(k, j.sources[k]);
    const L = Drawn.layers(j, true);
    L.forEach((l) => map.addLayer(l, "topo"));
    drawnIds = L.filter((l) => (l.layout || {}).visibility !== "none").map((l) => l.id);
  } catch (_) {
    if (ui.base === "map") ui.base = "topo";
  }
  showBase();
}

/* ---------- searching places ---------- */
async function geocode(q) {
  const m = q.trim().match(/^(-?\d+[.,]?\d*)\s*°?\s*[NS]?\s*[,; ]\s*(-?\d+[.,]?\d*)\s*°?\s*[EW]?$/i);
  if (m) {
    const la = +m[1].replace(",", "."),
      lo = +m[2].replace(",", ".");
    if (Math.abs(la) <= 85 && Math.abs(lo) <= 180) return [{ n: "", s: `${la}, ${lo}`, ll: [lo, la] }];
  }
  const b = map.getBounds(),
    vb = [b.getWest(), b.getNorth(), b.getEast(), b.getSouth()].map((v) => v.toFixed(3)).join(",");
  const T = [
    async () =>
      (
        await getJson(
          `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=7&accept-language=${lang}&viewbox=${vb}&q=${encodeURIComponent(q)}`,
          9000,
        )
      ).map((x) => {
        const a = x.display_name.split(", ");
        return { n: x.name || a[0], s: a.slice(1).join(", "), ll: [+x.lon, +x.lat] };
      }),
    async () =>
      (await getJson(`https://photon.komoot.io/api/?limit=7&q=${encodeURIComponent(q)}`, 9000)).features.map((f) => ({
        n: f.properties.name || f.properties.street || "",
        s: [f.properties.city, f.properties.county, f.properties.country].filter(Boolean).join(", "),
        ll: f.geometry.coordinates,
      })),
    async () =>
      (
        (
          await getJson(
            `https://geocoding-api.open-meteo.com/v1/search?count=7&language=${lang}&name=${encodeURIComponent(q)}`,
            9000,
          )
        ).results || []
      ).map((x) => ({ n: x.name, s: [x.admin1, x.country].filter(Boolean).join(", "), ll: [x.longitude, x.latitude] })),
  ];
  let ok = false;
  for (const f of T)
    try {
      const r = await f();
      ok = true;
      if (r.length) return r;
    } catch (_) {}
  if (!ok) throw new Error("offline");
  return [];
}
$("find").onsubmit = async (e) => {
  e.preventDefault();
  const q = $("q").value.trim(),
    h = $("hits");
  if (!q) return;
  h.hidden = false;
  h.innerHTML = `<p>${t("Hledám…")}</p>`;
  try {
    const R = await geocode(q);
    h.innerHTML = R.length ? "" : `<p>${t("Nic jsem nenašel. Zkuste přidat město nebo zemi.")}</p>`;
    R.forEach((r) => {
      const li = document.createElement("li"),
        b = document.createElement("button");
      b.type = "button";
      b.innerHTML = `${esc(r.n || r.s)}<small>${esc(r.n ? r.s : t("souřadnice"))}</small>`;
      b.onclick = () => {
        h.hidden = true;
        $("q").value = "";
        showTab("trip");
        addPoint(r.ll, { stop: true, name: r.n });
        P.pts.length > 1 ? fit() : map.flyTo({ center: r.ll, zoom: 12.5, duration: 900 });
      };
      li.append(b);
      h.append(li);
    });
  } catch (_) {
    h.innerHTML = `<p>${t("Hledání teď neodpovídá. Zkontrolujte internet, nebo klikněte přímo do mapy.")}</p>`;
  }
};
document.addEventListener("click", (e) => {
  if (!$("find").contains(e.target)) $("hits").hidden = true;
});
$("q").onkeydown = (e) => {
  if (e.key === "Escape") $("hits").hidden = true;
};

/* ---------- files ---------- */
function fromTrack(tracks, wpts, name) {
  // recorded lines + named places -> trip
  const g = [];
  tracks.forEach((t) =>
    t.forEach((c) => {
      const l = g[g.length - 1];
      if (!l || dist(l, c) > 0.0005) g.push([+c[0].toFixed(6), +c[1].toFixed(6)]);
    }),
  );
  if (g.length < 2) throw new UserError(t("V souboru není žádná trasa."));
  const s = simplify(g, 0.003),
    W = wpts
      .map((w) => ({ ...w, at: nearestOn(s, w.ll) }))
      .filter((w) => w.at.d < 0.4)
      .sort((a, b) => a.at.i + a.at.t - b.at.i - b.at.t),
    pts = [newPt(s[0], { stop: true })],
    legs = [];
  let i0 = 0,
    start = s[0];
  const L = lineKm(s),
    near = (a, b) => dist(a, b) < Math.min(0.25, L * 0.02);
  for (const w of W) {
    if (near(w.at.ll, s[0]) && !pts[0].name) {
      pts[0].name = w.n;
      continue;
    }
    if (near(w.at.ll, s[s.length - 1])) continue;
    const q = newPt(w.at.ll, { stop: true, name: w.n }),
      l = newLeg(ui.mode, { track: true });
    setGeom(l, [start, ...s.slice(i0 + 1, w.at.i + 1), q.ll]);
    legs.push(l);
    pts.push(q);
    start = q.ll;
    i0 = w.at.i;
  }
  const l = newLeg(ui.mode, { track: true }),
    e = newPt(s[s.length - 1], { stop: true }),
    we = wpts
      .slice()
      .reverse()
      .find((w) => near(w.ll, e.ll));
  if (we && we.n !== pts[0].name) e.name = we.n;
  setGeom(l, [start, ...s.slice(i0 + 1)]);
  legs.push(l);
  pts.push(e);
  return { name: name || "", pts, legs };
}
function parseFile(txt) {
  if (/^\s*[{[]/.test(txt)) {
    const j = JSON.parse(txt);
    if (j.pts && j.legs) return j;
    const T = [],
      W = [],
      F = j.features || [j];
    F.forEach((f) => {
      const g = f.geometry || f,
        n = (f.properties || {}).name || "";
      if (g.type === "LineString") T.push(g.coordinates);
      if (g.type === "MultiLineString") T.push(...g.coordinates);
      if (g.type === "Point") W.push({ n, ll: g.coordinates });
    });
    return fromTrack(T, W, "");
  }
  const x = new DOMParser().parseFromString(txt, "text/xml");
  if (x.querySelector("parsererror")) throw new UserError(t("Soubor se nedá přečíst."));
  const A = (s) => [...x.getElementsByTagNameNS("*", s)],
    nm = (e) => {
      const n = [...e.children].find((c) => c.localName === "name");
      return n ? n.textContent.trim() : "";
    },
    ll = (e) => [+e.getAttribute("lon"), +e.getAttribute("lat")];
  if (A("gpx").length) {
    let T = A("trkseg")
      .map((s) => [...s.children].filter((c) => c.localName === "trkpt").map(ll))
      .filter((t) => t.length > 1);
    if (!T.length) T = A("rte").map((r) => [...r.children].filter((c) => c.localName === "rtept").map(ll));
    return fromTrack(
      T,
      A("wpt").map((w) => ({ n: nm(w), ll: ll(w) })),
      (A("trk").map(nm)[0] || "").replace(/\.gpx$/i, ""),
    );
  }
  const cs = (e) =>
      e.textContent
        .trim()
        .split(/\s+/)
        .map((s) => s.split(",").slice(0, 2).map(Number)),
    T = [],
    W = [];
  A("Placemark").forEach((p) => {
    const c = [...p.getElementsByTagNameNS("*", "coordinates")];
    c.forEach((e) => {
      const g = cs(e);
      g.length > 1 ? T.push(g) : W.push({ n: nm(p), ll: g[0] });
    });
  });
  return fromTrack(T, W, "");
}
async function openFile(f) {
  try {
    const j = parseFile(await f.text());
    let add = false;
    if (
      P.pts.length &&
      !(await (async () => {
        const r = await ask(t("Otevřít novou trasu?"), t("V mapě už jedna cesta je."), [
          ["add", t("Připojit na konec")],
          ["new", t("Nahradit")],
        ]);
        add = r === "add";
        return r;
      })())
    )
      return;
    remember();
    if (add) {
      const l = newLeg(ui.mode),
        a = P.pts.length;
      P.pts.push(...j.pts);
      if (dist(P.pts[a - 1].ll, P.pts[a].ll) < 0.05) {
        P.pts.splice(a, 1);
        P.legs.push(...j.legs);
        P.legs[a - 1] && P.legs[a - 1].track && solve(P.legs[a - 1]);
      } else {
        P.legs.push(l, ...j.legs);
        solve(l);
      }
    } else {
      setTrip({ name: j.name || f.name.replace(/\.[^.]+$/, ""), pts: j.pts, legs: j.legs, set: j.set || P.set });
      ui.sel = null;
      $("name").value = P.name;
    }
    $("start").hidden = true;
    showTab("trip");
    refresh();
    P.legs.forEach((l) => l.st === "wait" && !Router.busy && solve(l));
    fit();
  } catch (e) {
    toast(`${f.name}: ${e instanceof UserError ? e.message : t("Soubor se nedá přečíst.")}`, { bad: true });
  }
}
function gpxText() {
  const n = (v) => v.map((c) => c.toFixed(6)),
    nm = esc(P.name || t("Trasa"));
  let g = [];
  P.legs.forEach((l, i) => g.push(...(i ? l.g.slice(1) : l.g)));
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Mapa a trasa" xmlns="http://www.topografix.com/GPX/1/1">\n${P.pts
    .filter((q) => q.name)
    .map((q) => {
      const [a, b] = n(q.ll);
      return `<wpt lat="${b}" lon="${a}"><name>${esc(q.name)}</name></wpt>`;
    })
    .join("\n")}\n<trk><name>${nm}</name><trkseg>\n${g
    .map((c) => {
      const [a, b] = n(c);
      return `<trkpt lat="${b}" lon="${a}"/>`;
    })
    .join("\n")}\n</trkseg></trk>\n</gpx>\n`;
}

export {
  ARC,
  STORE,
  addDrawn,
  closePop,
  drawList,
  drawMarks,
  drawTrip,
  fit,
  gpxText,
  map,
  newLeg,
  newPt,
  openFile,
  raster,
  ready,
  redoS,
  refresh,
  remember,
  showBase,
  solve,
  store,
  travel,
  undoS,
};
