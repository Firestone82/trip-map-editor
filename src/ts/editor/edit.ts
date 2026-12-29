import type { FeatureCollection } from "geojson";
import type { LngLat, Mode, Rect, XY } from "../types.ts";
import * as maplibregl from "maplibre-gl";
import { $, icon, toast } from "../core/dom.ts";
import { mx, my } from "../core/geo.ts";
import { clamp } from "../core/math.ts";
import { esc, kmText } from "../core/text.ts";
import { MODES, STOP_ICONS, colorOf } from "../core/transport.ts";
import { FC, LS, drawTrip, map } from "./map.ts";
import {
  addPoint,
  insertAt,
  movePoint,
  newLeg,
  redoS,
  remember,
  removePoint,
  sections,
  setMode,
  solve,
  store,
  travel,
  undoS,
} from "./trip.ts";
import { t } from "../i18n.ts";
import { chosen, partOf } from "./trip.ts";
import { P, film, ui } from "../state.ts";

/* ---------- list ---------- */
export function refresh() {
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
export const stopName = (i: number) => t(i === 0 ? "Začátek" : i === P.pts.length - 1 ? "Cíl" : "Zastávka"),
  label = (i: number) => P.pts[i].name || stopName(i);
export function drawList() {
  const ol = $("trip"),
    S = sections();
  ol.innerHTML = "";
  S.forEach((i, s) => {
    const q = P.pts[i],
      li = document.createElement("li");
    li.className = "stop";
    const ph = stopName(i);
    li.innerHTML = `<button class="ic" aria-label="${t("Značka a pauza")}">${icon(q.ic)}</button><input type="text" value="${esc(q.name)}" placeholder="${ph}" aria-label="${t("{a}: název", { a: ph })}" autocomplete="off" spellcheck="false"><button class="x" aria-label="${t("Smazat bod")}" title="${t("Smazat")}">${icon("xmark")}</button>`;
    li.querySelector<HTMLElement>(".ic")!.onclick = () => {
      map.easeTo({ center: q.ll });
      openPop(i);
    };
    li.querySelector<HTMLElement>(".x")!.onclick = () => removePoint(i);
    const inp = li.querySelector("input")!;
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
        if ((e.target as HTMLElement).tagName !== "SELECT") choose(i, true);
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
      const select = d.querySelector("select")!;
      select.onchange = () => setMode(i, j, select.value as Mode);
      ol.append(d);
    }
  });
  const T = P.legs.reduce((a, l) => a + l.km, 0);
  $("sum").hidden = !P.legs.length;
  $("km").textContent = kmText(T);
}
let renamed = ""; // id of the point being renamed: one step of undo is enough for it
function rename(i: number, v: string) {
  const q = P.pts[i];
  if (renamed !== q.id) {
    remember();
    renamed = q.id;
  }
  q.name = v;
  if (v) q.stop = true;
  drawMarks();
  store();
  film.stale = true;
}

function choose(i: number, zoom = false) {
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
function deletePart(i: number, j: number) {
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
const ghost = (f: FeatureCollection) => map.getSource<maplibregl.GeoJSONSource>("ghost")?.setData(f); // the dashed line while dragging
/* menu of the right mouse button */
type MenuItem = [icon: string, text: string, action: () => void];
function openMenu(title: string, L: MenuItem[], x: number, y: number) {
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
  m.querySelector("button")!.focus({ preventScroll: true });
}
function closeMenu() {
  $("menu").hidden = true;
}
function partMenu(i: number, j: number, at: { k: number; ll: LngLat } | null, x: number, y: number) {
  closePop();
  choose(i, false);
  openMenu(
    `${label(i)} – ${label(j)}`,
    [
      ...(at
        ? [["plus", t("Přidat zastávku tady"), () => openPop(insertAt(at.k, at.ll, { stop: true }))] as MenuItem]
        : []),
      ["trash", t("Smazat tento úsek"), () => deletePart(i, j)],
    ],
    x,
    y,
  );
}
function pointMenu(i: number, x: number, y: number) {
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
let popup: maplibregl.Popup | null = null,
  marks: maplibregl.Marker[] = [],
  dragging = false;
export function drawMarks() {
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
      ghost(FC(L));
    });
    m.on("dragend", () => {
      dragging = false;
      moved = Date.now();
      ghost(FC([]));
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
  const named = marks.filter((m) => m.getElement().classList.contains("flag")),
    last = named.length - 1,
    rank = (i: number) => (i === 0 ? 0 : i === last ? 1 : 2);
  flags = named
    .map((m, i) => ({ m, el: m.getElement(), i, w: m.getElement().offsetWidth, h: m.getElement().offsetHeight }))
    .sort((a, b) => rank(a.i) - rank(b.i) || a.i - b.i);
  declutter();
}
// names must not cover each other: with little room only the icon or the dot stays, the name shows on hover
let flags: { m: maplibregl.Marker; el: HTMLElement; i: number; w: number; h: number }[] = [];
function declutter() {
  const used: Rect[] = [];
  for (const f of flags) {
    const p = map.project(f.m.getLngLat()),
      box = (w: number): Rect => [p.x - w / 2, p.y - 13 - f.h, p.x + w / 2, p.y],
      free = (r: Rect) => !used.some((q) => r[0] < q[2] + 4 && r[2] > q[0] - 4 && r[1] < q[3] + 2 && r[3] > q[1] - 2),
      whole = box(f.w),
      size = free(whole) ? "" : free(box(30)) ? "short" : "dot";
    f.el.classList.toggle("short", size === "short");
    f.el.classList.toggle("dot", size === "dot");
    if (size !== "dot") used.push(size ? box(30) : whole);
  }
}
export function closePop() {
  if (popup) {
    const p = popup;
    popup = null;
    p.remove();
  }
}
function openPop(i: number) {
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
  const inp = d.querySelector<HTMLInputElement>("#pn")!;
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
  const wait = d.querySelector<HTMLInputElement>("#pp")!;
  wait.onchange = () => {
    once();
    q.pause = wait.value === "" ? null : clamp(+wait.value || 0, 0, 20);
    q.stop = true;
    refresh();
  };
  d.querySelectorAll<HTMLElement>(".icons button").forEach(
    (b) =>
      (b.onclick = () => {
        once();
        q.ic = b.dataset.n!;
        q.stop = true;
        d.querySelectorAll<HTMLElement>(".icons button").forEach((x) =>
          x.setAttribute("aria-pressed", String(x === b)),
        );
        refresh();
      }),
  );
  d.querySelector<HTMLElement>("#pok")!.onclick = closePop;
  d.querySelector<HTMLElement>("#pdel")!.onclick = () => removePoint(i);
  setTimeout(() => inp.focus({ preventScroll: true }), 60);
}
// legs under the pointer, the nearest first; counted from the route itself, so it also works before the map redraws
const flat = new WeakMap<LngLat[], XY[]>(); // route -> its points in map units
function linesAt(ll: LngLat, px = 11) {
  const x = mx(ll[0]),
    y = my(ll[1]),
    size = px / (512 * 2 ** map.getZoom()),
    found: { k: number; d: number }[] = [];
  P.legs.forEach((l, k) => {
    if (!l.g || l.g.length < 2) return;
    let f = flat.get(l.g);
    if (!f) flat.set(l.g, (f = l.g.map((c): XY => [mx(c[0]), my(c[1])])));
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
function lineAt(e: maplibregl.MapMouseEvent) {
  const L = linesAt(e.lngLat.toArray()),
    [a, b] = chosen();
  return L.find((k) => k >= a && k < b) ?? L[0] ?? -1;
}
// and a click goes through them one after another
function nextPart(e: maplibregl.MapMouseEvent) {
  const L = [...new Set(linesAt(e.lngLat.toArray()).map((k) => partOf(k)[0]))].sort((a, b) => a - b),
    now = L.indexOf(chosen()[0]);
  return now < 0 ? partOf(lineAt(e))[0] : L[(now + 1) % L.length];
}
/** Listens to the mouse and the keyboard on the map. */
export function initEditor() {
  addEventListener(
    "pointerdown",
    (e) => {
      if (!$("menu").contains(e.target as Node)) closeMenu();
    },
    true,
  );
  addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeMenu();
      closePop();
    }
  });
  let pull: { k: number; x: number; y: number; on: boolean } | null = null,
    skip = 0;
  map.on("mousemove", (e) => {
    if (pull) {
      if (!pull.on && Math.hypot(e.point.x - pull.x, e.point.y - pull.y) > 4) pull.on = true;
      if (pull.on) {
        const c = e.lngLat.toArray();
        ghost(FC([LS([P.pts[pull.k].ll, c, P.pts[pull.k + 1].ll])]));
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
    ghost(FC([]));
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
}
