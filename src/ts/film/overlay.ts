import type { Mode, Plan, Stop, XY } from "../types.ts";
import ICONS from "virtual:icons";
import { clamp, lerp, smoother, ss } from "../core/math.ts";
import { kmText } from "../core/text.ts";
import { MODES, RED, colorOf, light } from "../core/transport.ts";
import { VH, VW, camPoint } from "./camera.ts";
import { hidden, stopState, tagRect, tagW, textW } from "./labels.ts";
import { BASES, EXTRA } from "./style.ts";
import { locale, t as tr } from "../i18n.ts";
import { P, film } from "../state.ts";

/* ---------- drawing over the map, all sizes in 4K units ---------- */
type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
const FONT = (w: number, z: number) => `${w} ${z}px "Open Sans"`;
export function txt(
  g: Context,
  s: string,
  x: number,
  y: number,
  w: number,
  z: number,
  col: string,
  a = 1,
  al: CanvasTextAlign = "left",
  tr = 0,
  sh = 0.85,
  rim = false,
) {
  if (a <= 0.004) return 0;
  g.save();
  g.globalAlpha *= a;
  g.font = FONT(w, z);
  g.textAlign = al;
  g.textBaseline = "alphabetic";
  if ("letterSpacing" in g) g.letterSpacing = tr + "px";
  g.shadowColor = `rgba(0,0,0,${sh})`;
  g.shadowBlur = (z * 0.24 * film.H) / VH;
  g.shadowOffsetX = (z * 0.03 * film.H) / VH;
  g.shadowOffsetY = (z * 0.045 * film.H) / VH;
  if (rim) {
    g.lineJoin = "round";
    g.lineWidth = z * 0.13;
    g.strokeStyle = "rgba(12,20,26,.6)";
    g.strokeText(s, x, y);
  }
  g.fillStyle = col;
  g.fillText(s, x, y);
  if (sh > 0.7) g.fillText(s, x, y);
  const m = g.measureText(s).width;
  g.restore();
  return m;
}
function halo(
  g: Context,
  s: string,
  x: number,
  y: number,
  w: number,
  z: number,
  col: string,
  a: number,
  al: CanvasTextAlign,
) {
  g.save();
  g.globalAlpha *= a;
  g.font = FONT(w, z);
  g.textAlign = al;
  g.lineJoin = "round";
  g.lineWidth = z * 0.2;
  g.strokeStyle = "rgba(255,255,255,.92)";
  g.strokeText(s, x, y);
  g.fillStyle = col;
  g.fillText(s, x, y);
  g.restore();
} // names on the light drawn map
const PATHS: Record<string, Path2D> = {};
function glyph(g: Context, n: string, x: number, y: number, z: number, col: string) {
  const i = ICONS[n],
    p = PATHS[n] || (PATHS[n] = new Path2D(i[2])),
    k = z / i[1];
  g.save();
  g.translate(x - (i[0] * k) / 2, y - z / 2);
  g.scale(k, k);
  g.fillStyle = col;
  g.fill(p);
  g.restore();
}
function shadow(g: Context, a: number, b: number, dy: number) {
  g.shadowColor = `rgba(0,0,0,${a})`;
  g.shadowBlur = (b * film.H) / VH;
  g.shadowOffsetX = 0;
  g.shadowOffsetY = (dy * film.H) / VH;
}
function tag(g: Context, q: Stop, x: number, y: number, of: XY, a: number, e: number) {
  if (a <= 0.01) return;
  const w = q.w || (q.w = tagW(q)),
    h = 108,
    ox = of[0],
    X = x + ox + (ox ? Math.sign(ox) * Math.max(0, w / 2 - 54) : 0),
    Y = y + of[1];
  g.save();
  g.globalAlpha = a;
  g.save();
  shadow(g, 0.45, 14, 4);
  g.strokeStyle = "#fff";
  g.lineWidth = 7;
  g.lineCap = "round";
  g.beginPath();
  g.moveTo(x, y);
  g.lineTo(lerp(x, x + ox, e), lerp(y, Y, e));
  g.stroke();
  g.restore();
  g.fillStyle = "#fff";
  g.beginPath();
  g.arc(x, y, 19, 0, 7);
  g.fill();
  g.fillStyle = "#d7263d";
  g.beginPath();
  g.arc(x, y, 12, 0, 7);
  g.fill();
  g.translate(lerp(x, X, e), lerp(y, Y, e));
  g.scale(e, e);
  g.save();
  shadow(g, 0.55, 20, 8);
  g.fillStyle = "#fdfaf3";
  g.beginPath();
  g.roundRect(-w / 2, -h / 2, w, h, 16);
  g.fill();
  g.restore();
  glyph(g, q.ic, -w / 2 + 60 * 0.93, 0, 52, "#d7263d");
  g.font = FONT(700, 60);
  g.textBaseline = "alphabetic";
  g.textAlign = "left";
  g.fillStyle = "#1c2a33";
  g.fillText(q.name, -w / 2 + 60 * 1.57, 21);
  g.restore();
}
function pin(g: Context, m: Mode, x: number, y: number, e: number, col: string) {
  if (e <= 0.02) return;
  const r = 84;
  g.save();
  g.translate(x, y);
  g.scale(e, e);
  const body = (R: number, tip: number) => {
    const cy = -r * 1.62,
      a = 0.62;
    g.beginPath();
    g.arc(0, cy, R, Math.PI / 2 + a, Math.PI / 2 - a);
    g.quadraticCurveTo(R * 0.32, cy + R * 1.18, 0, tip);
    g.quadraticCurveTo(-R * 0.32, cy + R * 1.18, -R * Math.sin(a), cy + R * Math.cos(a));
    g.closePath();
  };
  g.save();
  shadow(g, 0.55, 22, 8);
  g.fillStyle = "#fff";
  body(r, 0);
  g.fill();
  g.restore();
  g.fillStyle = col;
  body(r * 0.86, -r * 0.24);
  g.fill();
  glyph(g, MODES[m].ic, 0, -r * 1.62, r * 0.94, light(col) ? "#1c2a33" : "#fff");
  g.restore();
}
export function overlay(g: Context, t: number) {
  const F = film.plan!,
    S = F.S,
    c = F.cam(t),
    K = film.H / VH,
    km = F.kmAt(t),
    s = F.at(km);
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, film.W, film.H);
  g.setTransform(K, 0, 0, K, 0, 0);
  const inI = S.intro ? 1 - ss(t, F.t1 - 1.1, F.t1 - 0.5) : 0,
    inO = S.outro ? ss(t, F.t2 + 0.8, F.t2 + 2) : 0,
    hud = S.intro ? ss(t, F.t1 - 0.5, F.t1 + 0.1) : ss(t, 0.2, 0.7),
    low = Math.max(hud, inI) * 0.62;
  const gr = g.createLinearGradient(0, VH - 720, 0, VH);
  gr.addColorStop(0, "rgba(8,14,20,0)");
  gr.addColorStop(1, `rgba(8,14,20,${low})`);
  g.fillStyle = gr;
  g.fillRect(0, VH - 720, VW, 720);
  /* names */
  const ni = clamp(t / F.ndt, 0, 1e9),
    i0 = Math.floor(ni);
  for (const q of F.names) {
    const a = lerp(q.on[i0] || 0, q.on[Math.min(i0 + 1, q.on.length - 1)] || 0, ni - i0);
    if (a < 0.01) continue;
    const p = camPoint(c, q.u, q.v, q.z);
    if (p.d <= 0) continue;
    const lt = S.base === "draw",
      T = (s: string, x: number, y: number, w: number, z: number, c1: string, c2: string, al: CanvasTextAlign) =>
        lt ? halo(g, s, x, y, w, z, c2, a, al) : txt(g, s, x, y, w, z, c1, a, al, 0, 0.85, true);
    if (q.kind === "water" && lt) halo(g, q.n, p.x, p.y + 16, 600, 46, "#1f5f8b", a, "center");
    else if (q.kind === "water") txt(g, q.n, p.x, p.y + 16, 600, 46, "#cfeaf6", a * 0.95, "center", 2, 0.8);
    else {
      const pk = q.kind === "peak",
        z = pk ? 44 : 50;
      g.save();
      g.globalAlpha = a;
      shadow(g, lt ? 0 : 0.8, 10, 2);
      g.fillStyle = lt ? "#1c2a33" : "#fff";
      g.beginPath();
      if (pk) {
        g.moveTo(p.x, p.y - 15);
        g.lineTo(p.x + 15, p.y + 11);
        g.lineTo(p.x - 15, p.y + 11);
        g.closePath();
      } else g.arc(p.x, p.y, 8.5, 0, 7);
      g.fill();
      g.restore();
      if (q.sub) {
        const w1 = textW(q.n, 600, z),
          w2 = textW(" " + q.sub, 400, 42);
        T(q.n, p.x - (w1 + w2) / 2, p.y - 30, 600, z, "#fff", "#1c2a33", "left");
        T(" " + q.sub, p.x - (w1 + w2) / 2 + w1, p.y - 30, 400, 42, "#f3ead6", "#4a5963", "left");
      } else T(q.n, p.x, p.y - 30, 600, z, "#fff", "#1c2a33", "center");
    }
  }
  /* stops and the pin */
  const L = F.stops
    .map((q) => ({ q, p: camPoint(c, q.u, q.v, q.z), st: stopState(F, q, t, c) }))
    .filter((o) => o.st.a > 0.01 && o.p.d > c.D * 0.12)
    .sort((a, b) => b.p.d - a.p.d);
  for (const o of L) {
    let a = o.st.a;
    const R = tagRect(o.q, o.p.x, o.p.y, o.st.of),
      ov = Math.max(20 - R[0], R[2] - VW + 20, 20 - R[1], R[3] - VH + 20, -o.p.x, o.p.x - VW, -o.p.y, o.p.y - VH, 0);
    a *= 1 - ss(ov, 0, 190);
    if (hud > 0 && S.km) a *= 1 - hud * ss(Math.min(R[2] - 2900, R[3] - (S.alt ? 1560 : 1800)), 0, 110);
    if (hud > 0 && S.prof) a *= 1 - hud * ss(Math.min(1700 - R[0], R[3] - 1800), 0, 110);
    if (c.o < 0.5 && hidden(F, c, o.q)) a *= 0.35;
    const e =
      S.view !== "all"
        ? lerp(0.75, 1, o.st.a)
        : t < F.t1 && S.intro
          ? 1
          : lerp(0.55, 1, smoother(clamp((t - o.q.t + 1.5) / 0.6, 0, 1)));
    tag(g, o.q, o.p.x, o.p.y, o.st.of, a, o.q.first || c.o > 0.3 ? 1 : e);
  }
  const p = camPoint(c, s.u, s.v, s.z),
    pe = S.intro ? ss(t, F.t1 - 0.9, F.t1 - 0.35) : ss(t, 0.1, 0.5);
  if (p.d > 0) pin(g, s.m, p.x, p.y, pe * lerp(1, 0.86, c.o), S.colors ? colorOf(s.m, S) : RED);
  /* title */
  const title = S.title || P.name;
  if (inI > 0 && title) {
    const z = Math.min(200, (200 * 2700) / Math.max(2700, textW(title, 800, 200))),
      a = inI * ss(t, 0.35, 1),
      e = smoother(clamp((t - 0.35) / 0.8, 0, 1));
    txt(g, title, 170 - 60 * (1 - e), VH - (S.sub ? 270 : 200), 800, z, "#fff", a);
    if (S.sub) txt(g, S.sub, 174, VH - 150, 600, 84, "#fff7e8", inI * ss(t, 0.9, 1.5), "left", 1);
  }
  /* numbers */
  if (S.km && hud > 0) {
    const fin = inO,
      x = VW - 170,
      y = VH - 150 - (fin > 0 ? 0 : 0),
      v = kmText(km),
      wu = txt(g, "km", x, y, 700, 84, "#fff", hud, "right");
    txt(g, v, x - wu - 24, y, 800, 210, "#fff", hud, "right");
    txt(g, tr(MODES[s.m].hud), x, y + 74, 600, 58, "#fff7e8", hud * (1 - ss(fin, 0, 0.45)), "right", 1);
    if (fin > 0)
      txt(
        g,
        F.by.map(([m, k]) => (F.by.length > 1 ? `${tr(MODES[m].hud)} ${kmText(k)} km` : tr(MODES[m].hud))).join(", "),
        x,
        y + 74,
        600,
        58,
        "#fff7e8",
        hud * ss(fin, 0.5, 1),
        "right",
        1,
      );
  }
  if (S.alt && hud > 0 && s.m !== "plane" && s.m !== "boat") {
    const y = VH - 150 - (S.km ? 245 : 0),
      a = hud * (1 - inO),
      w = txt(g, tr("m n. m."), VW - 170, y, 600, 58, "#fff7e8", a, "right");
    txt(g, Math.max(0, Math.round(s.alt)).toLocaleString(locale), VW - 170 - w - 20, y, 800, 112, "#fff", a, "right");
  }
  if (S.prof && hud > 0) profile(g, F, km, hud, inO, s.m);
  if (S.credit)
    txt(g, `${(BASES[S.base] || BASES.esri).c} · ${EXTRA}`, 42, VH - 26, 400, 27, "#fff", 0.72, "left", 0, 0.7);
}
function profile(g: Context, F: Plan, km: number, a: number, fin: number, m: Mode) {
  const x0 = 170,
    x1 = 1650,
    y0 = VH - 130,
    h = 200,
    n = F.K.length,
    st = Math.max(1, Math.floor(n / 500));
  if (!F.pf) {
    let lo = 1e9,
      hi = -1e9;
    for (let i = 0; i < n; i++) {
      lo = Math.min(lo, F.alt[i]);
      hi = Math.max(hi, F.alt[i]);
    }
    F.pf = [lo, Math.max(hi - lo, 40)];
  }
  const [low, range] = F.pf;
  const X = (k: number) => x0 + ((x1 - x0) * k) / F.km,
    Y = (z: number) => y0 - 26 - ((z - low) / range) * h,
    L: number[] = [];
  for (let i = 0; i < n; i += st) L.push(i);
  if (L[L.length - 1] !== n - 1) L.push(n - 1);
  const hy = Y(F.at(km).alt),
    hx = X(km);
  g.save();
  g.globalAlpha = a;
  g.lineJoin = "round";
  for (const l of F.legs) {
    if (l.k0 >= km) break;
    const e = Math.min(km, l.k1);
    g.beginPath();
    g.moveTo(X(l.k0), y0);
    g.lineTo(X(l.k0), Y(F.at(l.k0).alt));
    for (const i of L) if (F.K[i] > l.k0 && F.K[i] < e) g.lineTo(X(F.K[i]), Y(F.alt[i]));
    g.lineTo(X(e), Y(F.at(e).alt));
    g.lineTo(X(e), y0);
    g.closePath();
    g.fillStyle = F.S.colors ? colorOf(l.mode, F.S) : RED;
    g.globalAlpha = a * 0.88;
    g.fill();
  }
  g.globalAlpha = a;
  shadow(g, 0.6, 8, 2);
  g.strokeStyle = "#fff";
  g.lineWidth = 6;
  g.beginPath();
  L.forEach((i, j) => (j ? g.lineTo(X(F.K[i]), Y(F.alt[i])) : g.moveTo(X(F.K[i]), Y(F.alt[i]))));
  g.stroke();
  g.fillStyle = "#fff";
  g.beginPath();
  g.arc(hx, hy, 17, 0, 7);
  g.fill();
  g.restore();
  g.save();
  g.globalAlpha = a;
  g.fillStyle = F.S.colors ? colorOf(m, F.S) : RED;
  g.beginPath();
  g.arc(hx, hy, 11, 0, 7);
  g.fill();
  g.restore();
  if (fin > 0) {
    let x = x0;
    for (const [s, v] of [
      ["↑", F.up],
      ["↓", F.down],
    ] as const)
      x += txt(g, `${s} ${Math.round(v).toLocaleString(locale)} m`, x, y0 - h - 70, 700, 80, "#fff", a * fin) + 64;
  }
}
