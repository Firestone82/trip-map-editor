import maplibregl from "maplibre-gl/dist/maplibre-gl.js";
import { Muxer, ArrayBufferTarget, FileSystemWritableFileStreamTarget } from "mp4-muxer";
import ICONS from "virtual:icons";
import { P, film } from "./state.js";
import { UserError, locale, t as tr } from "./i18n.js";
import {
  $,
  Drawn,
  MODES,
  RAD,
  RED,
  clamp,
  colorOf,
  download,
  fileName,
  icon,
  kmText,
  latOf,
  lerp,
  light,
  lngOf,
  sleep,
  smoother,
  ss,
  timeText,
  toast,
} from "./core.js";
import { ARC, raster } from "./edit.js";
import { FL, VH, VW, camPoint, mpu } from "./camera.js";
import { AUTO, Stopped, buildPlan, hidden, stopState, tagRect, tagW, textW } from "./plan.js";
import { fillSettings } from "./main.js";

/* ---------- drawing the film: 3D map, route, labels; player and export ---------- */
const BASES = {
  esri: { n: "Letecká, celý svět", l: ["esriL", "esri"], c: "Esri, Maxar, Earthstar Geographics" },
  cuzk: { n: "Letecká, Česko nejostřeji", l: ["esriL", "esri", "cuzk"], c: "ČÚZK · Esri, Maxar" },
  at: { n: "Letecká, Rakousko nejostřeji", l: ["esriL", "esri", "at"], c: "basemap.at · Esri, Maxar" },
  s2: {
    n: "Satelitní bez mraků, pro velké vzdálenosti",
    l: ["s2"],
    c: "Sentinel-2 cloudless, s2maps.eu, EOX (Copernicus 2016)",
  },
  draw: { n: "Kreslená mapa", l: [], c: "OpenFreeMap" },
};
const EXTRA = `© OpenStreetMap · ${tr("výšky")} Mapzen/AWS`;
const S_ = () => ({ ...AUTO, ...P.set });

const VS = `#version 300 es
precision highp float;
in vec4 a0;in vec2 a1;in vec4 b0;in vec2 b1;in vec3 col;in vec2 q;
uniform vec4 uC;uniform float uK,uEl,uD,uF,uHW,uFix;uniform mat3 uR;uniform vec2 uV,uS;uniform vec3 uZ;uniform vec4 uCol;
out vec2 p,A,B;out float hw;out vec3 c;
vec3 cam(vec4 h,float z){return uR*vec3(((h.x-uC.x)+(h.y-uC.y))*uK,-((h.z-uC.z)+(h.w-uC.w))*uK,z-uEl)+vec3(0.,0.,uD);}
void main(){
  float s0=clamp((uS.x-a1.y)/max(b1.y-a1.y,1e-9),0.,1.),s1=clamp((uS.y-a1.y)/max(b1.y-a1.y,1e-9),0.,1.);
  if(s1<=s0){gl_Position=vec4(2.,2.,2.,1.);return;}
  vec3 a=cam(a0,a1.x),b=cam(b0,b1.x),d=b-a;b=a+d*s1;a=a+d*s0;float n=uD*.03;
  if(a.z<n&&b.z<n){gl_Position=vec4(2.,2.,2.,1.);return;}
  if(a.z<n)a=mix(a,b,(n-a.z)/(b.z-a.z));if(b.z<n)b=mix(b,a,(n-b.z)/(a.z-b.z));
  A=uF*a.xy/a.z;B=uF*b.xy/b.z;vec3 e=q.x<0.?a:b;hw=max(uHW*mix(1.,clamp(sqrt(uD/e.z),.5,1.5),uFix),.6);
  vec2 u=B-A;float L=length(u);u=L>1e-4?u/L:vec2(1.,0.);vec2 v=vec2(-u.y,u.x);p=(q.x<0.?A:B)+u*q.x*(hw+1.5)+v*q.y*(hw+1.5);
  float w=e.z*uF/uD;gl_Position=vec4(p/(uV*.5),uZ.x+uZ.y/(w*(1.-uZ.z)),1.);c=mix(col,uCol.rgb,uCol.a);
}`,
  FS = `#version 300 es
precision highp float;in vec2 p,A,B;in float hw;in vec3 c;uniform float uO;uniform int uM;out vec4 o;
void main(){vec2 d=B-A;float t=clamp(dot(p-A,d)/max(dot(d,d),1e-6),0.,1.),r=length(p-A-d*t),a=clamp(hw-r+.5,0.,1.)*uO;if(a<=0.)discard;o=uM==0?vec4(c*a,a):uM==1?vec4(a):vec4(uO-a);}`;
const VQ = `#version 300 es\nvoid main(){gl_Position=vec4(vec2(gl_VertexID&1,gl_VertexID>>1)*4.-1.,0.,1.);}`,
  FQ = `#version 300 es\nprecision mediump float;uniform vec3 k;out vec4 o;void main(){o=vec4(k,1.);}`;

class RouteLayer {
  // the route as a crisp line that hides behind mountains
  constructor() {
    this.id = "route";
    this.type = "custom";
    this.renderingMode = "3d";
    this.st = null;
  }
  onAdd(m, gl) {
    this.gl = gl;
    const sh = (t, s) => {
        const x = gl.createShader(t);
        gl.shaderSource(x, s);
        gl.compileShader(x);
        if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x));
        return x;
      },
      p = (this.p = gl.createProgram());
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    this.u = {};
    for (const n of ["uC", "uK", "uEl", "uD", "uF", "uHW", "uFix", "uR", "uV", "uS", "uZ", "uCol", "uO", "uM"])
      this.u[n] = gl.getUniformLocation(p, n);
    this.p2 = gl.createProgram();
    gl.attachShader(this.p2, sh(gl.VERTEX_SHADER, VQ));
    gl.attachShader(this.p2, sh(gl.FRAGMENT_SHADER, FQ));
    gl.linkProgram(this.p2);
    this.u2 = gl.getUniformLocation(this.p2, "k");
    this.v2 = gl.createVertexArray();
    this.b = gl.createBuffer();
    this.bc = gl.createBuffer();
    this.bq = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bq);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.vao = gl.createVertexArray();
    if (this.F) this.data(this.F);
  }
  data(F) {
    this.F = F;
    const gl = this.gl;
    if (!gl) return;
    const n = F.U.length,
      a = new Float32Array(n * 6),
      c = new Float32Array(n * 3),
      rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
    for (let i = 0; i < n; i++) {
      const u = Math.fround(F.U[i]),
        v = Math.fround(F.V[i]);
      a.set([u, F.U[i] - u, v, F.V[i] - v, F.Z[i], F.K[i]], i * 6);
    }
    for (let i = 0; i < n - 1; i++) c.set(rgb(F.S.colors ? colorOf(F.M[i + 1], F.S) : RED), i * 3);
    gl.bindVertexArray(this.vao);
    const at = (nm, s, st, of, dv) => {
      const l = gl.getAttribLocation(this.p, nm);
      if (l < 0) return;
      gl.enableVertexAttribArray(l);
      gl.vertexAttribPointer(l, s, gl.FLOAT, false, st, of);
      gl.vertexAttribDivisor(l, dv);
    };
    gl.bindBuffer(gl.ARRAY_BUFFER, this.b);
    gl.bufferData(gl.ARRAY_BUFFER, a, gl.STATIC_DRAW);
    at("a0", 4, 24, 0, 1);
    at("a1", 2, 24, 16, 1);
    at("b0", 4, 24, 24, 1);
    at("b1", 2, 24, 40, 1);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bc);
    gl.bufferData(gl.ARRAY_BUFFER, c, gl.STATIC_DRAW);
    at("col", 3, 12, 0, 1);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bq);
    at("q", 2, 8, 0, 0);
    gl.bindVertexArray(null);
    this.n = n - 1;
  }
  render(gl, o) {
    const s = this.st;
    if (!s || !this.n) return;
    const c = s.c,
      u = this.u,
      cb = Math.cos(c.b * RAD),
      sb = Math.sin(c.b * RAD),
      cp = Math.cos(c.p * RAD),
      sp = Math.sin(c.p * RAD),
      fu = Math.fround(c.u),
      fv = Math.fround(c.v),
      k = film.H / VH,
      thick = 0.62 * this.F.S.line,
      f = o.farZ,
      n = o.nearZ;
    gl.useProgram(this.p);
    gl.bindVertexArray(this.vao);
    gl.uniform4f(u.uC, fu, c.u - fu, fv, c.v - fv);
    gl.uniform1f(u.uK, mpu(c.v));
    gl.uniform1f(u.uEl, c.el);
    gl.uniform1f(u.uD, c.D);
    gl.uniform1f(u.uF, FL * k);
    gl.uniform2f(u.uV, film.W, film.H);
    gl.uniformMatrix3fv(u.uR, false, [cb, sb * cp, sb * sp, -sb, cb * cp, cb * sp, 0, sp, -cp]); // columns: east, north, up -> right, upwards on screen, depth
    gl.uniform3f(u.uZ, (f + n) / (f - n), (-2 * f * n) / (f - n), 0.012);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(false);
    const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255),
      draw = (a, b, w, fn) => {
        gl.depthFunc(fn);
        gl.uniform2f(u.uS, a, b);
        gl.uniform1f(u.uHW, (w * k * thick) / 2);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.n);
      };
    const line = (a, b, w, col, mixc, fn) => {
        if (b <= a) return;
        gl.uniform1i(u.uM, 0);
        gl.uniform4f(u.uCol, ...col, mixc);
        gl.uniform1f(u.uO, 1);
        draw(a, b, w, fn);
      },
      W_ = [1, 1, 1];
    gl.uniform1f(u.uFix, 1);
    // see-through line without darker joints: the shape is collected in the alpha channel, then coloured once
    const soft = (a, b, w, col, op, hole) => {
      if (b <= a || op < 0.01) return;
      gl.colorMask(false, false, false, true);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(u.uO, op);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.blendEquation(gl.MAX);
      gl.uniform1i(u.uM, 1);
      draw(a, b, w, gl.LEQUAL);
      if (hole) {
        gl.blendEquation(gl.MIN);
        gl.uniform1i(u.uM, 2);
        draw(a, b, hole, gl.LEQUAL);
      }
      gl.colorMask(true, true, true, false);
      gl.blendEquation(gl.FUNC_ADD);
      gl.blendFunc(gl.DST_ALPHA, gl.ONE_MINUS_DST_ALPHA);
      gl.disable(gl.DEPTH_TEST);
      gl.useProgram(this.p2);
      gl.bindVertexArray(this.v2);
      gl.uniform3f(this.u2, ...col);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.useProgram(this.p);
      gl.bindVertexArray(this.vao);
      gl.enable(gl.DEPTH_TEST);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.colorMask(false, false, false, true);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.colorMask(true, true, true, true);
    };
    const F = this.F,
      lt = F.S.base === "draw",
      edge = [0.1, 0.14, 0.17],
      pale = lt ? [0.93, 0.95, 0.96] : W_,
      ahead = (a, b, op) => {
        if (op > 0.99) {
          line(a, b, lt ? 19 : 15, edge, 1, gl.LEQUAL);
          line(a, b, 8, pale, 1, gl.LEQUAL);
        } else {
          soft(a, b, lt ? 19 : 15, edge, op, 8);
          soft(a, b, 8, pale, op);
        }
      };
    const done = (a, b, op) => {
      if (op > 0.99) {
        line(a, b, 8, W_, 0.45, gl.GREATER);
        line(a, b, 29, W_, 1, gl.LEQUAL);
        line(a, b, 18, W_, 0, gl.LEQUAL);
      } else
        for (const p of F.pieces) {
          const x = Math.max(a, p.k0),
            y = Math.min(b, p.k1);
          soft(x, y, 29, W_, op, 18);
          soft(x, y, 18, rgb(F.S.colors ? colorOf(p.mode, F.S) : RED), op);
        }
    };
    const L = F.lines(s.t, s.km);
    L.filter((l) => l.kind === "ahead").forEach((l) => ahead(l.a, l.b, l.o));
    L.filter((l) => l.kind === "done")
      .sort((a, b) => a.o - b.o)
      .forEach((l) => done(l.a, l.b, l.o));
    gl.bindVertexArray(null);
    gl.depthFunc(gl.LEQUAL);
  }
}
// the aerial map has two sets of pictures with different colours: far (up to zoom 11) and near; the near one fades in with the camera distance
async function filmStyle(S) {
  const B = BASES[S.base] || BASES.esri,
    src = {
      esriL: raster(ARC + "World_Imagery/MapServer/tile/{z}/{y}/{x}", { maxzoom: 11 }),
      esri: raster(ARC + "World_Imagery/MapServer/tile/{z}/{y}/{x}", { minzoom: 12, maxzoom: 18 }),
      cuzk: raster("https://ags.cuzk.gov.cz/arcgis1/rest/services/ORTOFOTO_WM/MapServer/tile/{z}/{y}/{x}", {
        minzoom: 9,
        maxzoom: 20,
        bounds: [12.05, 48.5, 18.9, 51.1],
      }),
      at: raster("https://mapsneu.wien.gv.at/basemap/bmaporthofoto30cm/normal/google3857/{z}/{y}/{x}.jpeg", {
        minzoom: 9,
        maxzoom: 19,
        bounds: [9.5, 46.35, 17.2, 49.05],
      }),
      s2: raster("https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg", { maxzoom: 14 }),
    },
    U = {};
  B.l.forEach((k) => (U[k] = src[k]));
  const dem = {
      type: "raster-dem",
      tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"],
      encoding: "terrarium",
      tileSize: 256,
      maxzoom: 13,
    },
    air = S.base !== "draw",
    dj = air ? null : await Drawn.get(),
    drawn = air ? [] : Drawn.layers(dj, false);
  if (dj) Object.assign(U, dj.sources);
  return {
    version: 8,
    ...(dj ? { glyphs: dj.glyphs, sprite: dj.sprite } : {}),
    sources: { ...U, dem, shade: { ...dem }, omt: { type: "vector", url: "https://tiles.openfreemap.org/planet" } },
    terrain: { source: "dem", exaggeration: +S.ex },
    sky: {
      "sky-color": "#5f9bd3",
      "horizon-color": "#dfeaf2",
      "fog-color": "#d3e0e9",
      "sky-horizon-blend": 0.7,
      "horizon-fog-blend": 0.7,
      "fog-ground-blend": 0.82,
      "atmosphere-blend": 0,
    },
    layers: [
      { id: "bg", type: "background", paint: { "background-color": air ? "#53684f" : "#e9e6df" } },
      ...(air ? [] : drawn),
      ...B.l.map((k) => ({
        id: k,
        type: "raster",
        source: k,
        paint: {
          "raster-fade-duration": 0,
          "raster-resampling": "linear",
          ...(k === "esri" ? { "raster-opacity-transition": { duration: 0, delay: 0 } } : {}),
          ...(k === "s2"
            ? { "raster-brightness-min": 0.09, "raster-contrast": 0.12, "raster-saturation": 0.1 }
            : { "raster-saturation": 0.06, "raster-brightness-min": 0.05 }),
        },
      })),
      {
        id: "shade",
        type: "hillshade",
        source: "shade",
        paint: {
          "hillshade-exaggeration": air ? 0.22 : 0.42,
          "hillshade-shadow-color": "#0f1c26",
          "hillshade-highlight-color": "#ffffff",
          "hillshade-accent-color": "#24343d",
          "hillshade-illumination-anchor": "map",
        },
      },
      ...(S.border
        ? [
            {
              id: "border0",
              type: "line",
              source: "omt",
              "source-layer": "boundary",
              filter: ["all", ["==", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1]],
              paint: { "line-color": "#10202a", "line-opacity": 0.55, "line-width": 5 },
            },
            {
              id: "border",
              type: "line",
              source: "omt",
              "source-layer": "boundary",
              filter: ["all", ["==", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1]],
              paint: { "line-color": "#ffffff", "line-width": 2.6, "line-dasharray": [4, 2.5] },
            },
          ]
        : []),
    ],
  };
}
function setSize(W, H) {
  film.W = W;
  film.H = H;
  const s = $("stage");
  s.style.width = W + "px";
  s.style.height = H + "px";
  const o = $("ov");
  o.width = W;
  o.height = H;
  if (film.map) film.map.resize();
  scale();
}
function scale() {
  const v = $("view").getBoundingClientRect(),
    k = Math.min(v.width / film.W, v.height / film.H) || 1;
  $("stage").style.transform =
    `translate(${(v.width - film.W * k) / 2}px,${(v.height - film.H * k) / 2}px) scale(${k})`;
}
addEventListener("resize", scale);
async function openFilmMap(S) {
  const key = [S.base, S.ex, S.border].join();
  if (film.map && film.key === key) return;
  film.key = key;
  if (film.map) {
    film.map.remove();
    film.map = null;
  }
  const style = await filmStyle(S),
    m = (film.map = new maplibregl.Map({
      container: "gl",
      style,
      center: [15, 50],
      zoom: 5,
      interactive: false,
      attributionControl: false,
      fadeDuration: 0,
      pixelRatio: 1,
      maxPitch: 85,
      maxZoom: 22,
      maxCanvasSize: [8192, 8192],
      canvasContextAttributes: { antialias: true, preserveDrawingBuffer: true, powerPreference: "high-performance" },
      maxTileCacheSize: 900,
      validateStyle: false,
      trackResize: false,
    }));
  m._elevateCameraIfInsideTerrain = () => ({});
  m.setCenterClampedToGround(false);
  m.on("error", () => {});
  film.layer = new RouteLayer();
  if (film.plan) film.layer.F = film.plan;
  await new Promise((r) => m.once("style.load", r));
  m.addLayer(film.layer);
  film.op = 1;
  const e = m.getSource("esri");
  if (e) {
    m.setSourceTileLodParams(...film.lod, "esri");
    const f = e.calculateTileZoom;
    e.calculateTileZoom = (...a) => (film.op > 0 ? Math.max(f(...a), 12.01) : 0);
  }
}
function place(t) {
  // camera and route for time t, drawn at once
  const F = film.plan,
    c = F.cam(t),
    lat = latOf(c.v),
    fpx = (FL * film.H) / VH,
    zoom = Math.log2(((fpx / c.D) * mpu(c.v)) / 512);
  film.layer.st = { c, t, km: F.kmAt(t) };
  const op = Math.round(ss(Math.log2((((FL * 0.5) / c.D) * mpu(c.v)) / 512), 10.5, 10.95) * 50) / 50;
  if (op !== film.op && film.map.getLayer("esri")) {
    film.op = op;
    film.map.setPaintProperty("esri", "raster-opacity", op);
  }
  film.map.jumpTo({ center: [lngOf(c.u), lat], zoom, bearing: c.b, pitch: c.p, elevation: c.el });
  film.map.redraw();
  return c;
}
/* ---------- drawing over the map, all sizes in 4K units ---------- */
const FONT = (w, z) => `${w} ${z}px "Open Sans"`;
function txt(g, s, x, y, w, z, col, a = 1, al = "left", tr = 0, sh = 0.85, rim = false) {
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
function halo(g, s, x, y, w, z, col, a, al) {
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
const PATHS = {};
function glyph(g, n, x, y, z, col) {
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
function shadow(g, a, b, dy) {
  g.shadowColor = `rgba(0,0,0,${a})`;
  g.shadowBlur = (b * film.H) / VH;
  g.shadowOffsetX = 0;
  g.shadowOffsetY = (dy * film.H) / VH;
}
function tag(g, q, x, y, of, a, e) {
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
function pin(g, m, x, y, e, col) {
  if (e <= 0.02) return;
  const r = 84;
  g.save();
  g.translate(x, y);
  g.scale(e, e);
  const body = (R, tip) => {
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
function overlay(g, t) {
  const F = film.plan,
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
      T = (s, x, y, w, z, c1, c2, al) =>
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
function profile(g, F, km, a, fin, m) {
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
  const X = (k) => x0 + ((x1 - x0) * k) / F.km,
    Y = (z) => y0 - 26 - ((z - F.pf[0]) / F.pf[1]) * h,
    L = [];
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
    ])
      x += txt(g, `${s} ${Math.round(v).toLocaleString(locale)} m`, x, y0 - h - 70, 700, 80, "#fff", a * fin) + 64;
  }
}
/* ---------- player ---------- */
const ctxO = $("ov").getContext("2d");
function show(t) {
  film.t = clamp(t, 0, film.plan.T);
  place(film.t);
  overlay(ctxO, film.t);
  $("seek").value = (film.t / film.plan.T) * 1000;
  $("time").textContent = `${timeText(film.t)} / ${timeText(film.plan.T)}`;
}
function setPlay(on) {
  film.play = on;
  $("play").innerHTML = icon(on ? "pause" : "play");
  $("play").setAttribute("aria-label", tr(on ? "Zastavit" : "Přehrát"));
  if (on) {
    if (film.t >= film.plan.T - 0.05) film.t = 0;
    let l = performance.now();
    const f = (n) => {
      if (!film.play) return;
      const d = Math.min(0.1, (n - l) / 1000);
      l = n;
      show(film.t + d);
      if (film.t >= film.plan.T) return setPlay(false);
      requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  }
}
let making = 0;
const stopMaking = () => {
  making++;
};
// the film is being prepared: the picture, the buttons below and the option just changed say so
function busy(text) {
  const on = text !== null;
  $("busy").hidden = !on;
  $("view").classList.toggle("busy", on);
  if (on) $("busy").querySelector("span").textContent = text;
  for (const id of ["mp4", "png"]) $(id).disabled = on;
  $("mp4").classList.toggle("work", on);
  $("mp4").querySelector("span").textContent = tr(on ? "Připravuji animaci…" : "Uložit video");
  $("play").disabled = $("seek").disabled = on && !film.plan;
  if (!on) document.querySelectorAll(".wait").forEach((e) => e.classList.remove("wait"));
}
// pieces of the map still on the way while the film plays or is moved by hand
setInterval(() => {
  const on =
    !$("film").hidden &&
    $("busy").hidden &&
    film.map &&
    !$("dlg").open &&
    $("render").hidden &&
    !film.map.areTilesLoaded();
  $("loading").classList.toggle("on", !!on && loadingSince && performance.now() - loadingSince > 500);
  loadingSince = on ? loadingSince || performance.now() : 0;
}, 250);
let loadingSince = 0;
async function make(keep = false) {
  // plan the film again with the present settings
  const my = ++making,
    S = S_(),
    L = P.legs,
    k = L.reduce((a, l) => a + l.km, 0),
    foot = L.filter((l) => ["walk", "bike", "cable"].includes(l.mode)).reduce((a, l) => a + l.km, 0);
  if (S.alt === null) S.alt = foot > k * 0.5 && k < 200;
  if (S.prof === null) S.prof = foot > k * 0.5 && k < 200;
  const was = film.resume || film.play;
  film.resume = false;
  busy(tr("Připravuji mapu…"));
  if (film.plan) setPlay(false);
  try {
    for (let i = 0; L.some((l) => l.st === "wait"); i++) {
      busy(tr("Dohledávám cestu…"));
      if (i > 160) throw new UserError(tr("Cesta se pořád hledá. Zkuste to za chvíli."));
      await sleep(250);
      if (my !== making) return;
    }
    await document.fonts.ready;
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r))); // the sign of work shows before the counting
    if (my !== making) return;
    const F = await buildPlan(P, S, busy, () => my === making);
    if (my !== making) return;
    const r = film.plan ? film.t / film.plan.T : 0;
    film.plan = F;
    busy(tr("Načítám mapu…"));
    await openFilmMap(S);
    if (my !== making) return;
    film.layer.data(F);
    film.stale = false;
    fillSettings();
    const t = keep ? r * F.T : 0;
    show(t);
    await settle(t, 12000);
    if (my !== making) return;
    show(t);
    busy(null);
    if (film.auto && (!keep || was)) setPlay(true);
  } catch (e) {
    if (my === making && !(e instanceof Stopped)) {
      busy(null);
      toast(
        e instanceof UserError ? e.message : tr("Mapu se nepodařilo načíst. Zkontrolujte internet a zkuste to znovu."),
        { bad: true, act: tr("Zkusit znovu"), fn: () => make(keep) },
      );
      console.error(e);
    }
  }
}
const pulse = (() => {
  const w = new Worker(URL.createObjectURL(new Blob(["onmessage=e=>setTimeout(()=>postMessage(0),e.data)"])));
  let q = [];
  w.onmessage = () => q.shift()();
  return (ms) =>
    new Promise((r) => {
      q.push(r);
      w.postMessage(ms);
    });
})(); // a clock that also runs in a hidden tab
async function settle(t, max = 20000) {
  const m = film.map,
    t0 = performance.now();
  for (let ok = 0; ok < 2;) {
    place(t);
    if (m.areTilesLoaded() && m.isStyleLoaded() !== false) ok++;
    else {
      ok = 0;
      do await pulse(6);
      while (!m.areTilesLoaded() && performance.now() - t0 < max);
    }
    if (performance.now() - t0 > max) return false;
  }
  return true;
}
/* ---------- export ---------- */
async function codec(W, H, fps, rate) {
  const lv = H > 1080 ? (fps > 30 ? "34" : "33") : fps > 30 ? "2a" : "28";
  for (const hw of ["prefer-hardware", "no-preference"])
    for (const p of ["6400", "4d00", "4200", "42e0"]) {
      const c = {
        codec: "avc1." + p + lv,
        width: W,
        height: H,
        bitrate: rate,
        framerate: fps,
        hardwareAcceleration: hw,
        latencyMode: "quality",
        avc: { format: "avc" },
      };
      try {
        if ((await VideoEncoder.isConfigSupported(c)).supported) return { c, k: "avc" };
      } catch (_) {}
    }
  for (const x of ["vp09.00.51.08", "av01.0.12M.08"]) {
    const c = { codec: x, width: W, height: H, bitrate: rate, framerate: fps };
    try {
      if ((await VideoEncoder.isConfigSupported(c)).supported) return { c, k: x[0] === "v" ? "vp9" : "av1" };
    } catch (_) {}
  }
  return null;
}
class Yuv {
  // picture -> NV12 in TV range (bt709), so televisions and editors show the same colours
  constructor(W, H) {
    this.W = W;
    this.H = H;
    const c = new OffscreenCanvas(W / 4, H * 1.5),
      g = (this.g = c.getContext("webgl2", {
        alpha: true,
        antialias: false,
        premultipliedAlpha: false,
        preserveDrawingBuffer: true,
      }));
    if (!g) throw new Error("webgl");
    const sh = (t, s) => {
        const x = g.createShader(t);
        g.shaderSource(x, s);
        g.compileShader(x);
        if (!g.getShaderParameter(x, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(x));
        return x;
      },
      p = g.createProgram();
    g.attachShader(
      p,
      sh(
        g.VERTEX_SHADER,
        `#version 300 es\nvoid main(){gl_Position=vec4(vec2(gl_VertexID&1,gl_VertexID>>1)*4.-1.,0.,1.);}`,
      ),
    );
    g.attachShader(
      p,
      sh(
        g.FRAGMENT_SHADER,
        `#version 300 es
precision highp float;precision highp int;uniform sampler2D t;uniform ivec2 s;out vec4 o;
float Y(ivec2 p){return dot(texelFetch(t,p,0).rgb,vec3(.182586,.614231,.062007))+.062745;}
vec2 C(ivec2 p){vec3 c=(texelFetch(t,p,0).rgb+texelFetch(t,p+ivec2(1,0),0).rgb+texelFetch(t,p+ivec2(0,1),0).rgb+texelFetch(t,p+ivec2(1,1),0).rgb)*.25;return vec2(dot(c,vec3(-.100644,-.338572,.439216)),dot(c,vec3(.439216,-.398942,-.040274)))+.501961;}
void main(){ivec2 p=ivec2(gl_FragCoord.xy);int x=p.x*4;if(p.y<s.y){o=vec4(Y(ivec2(x,p.y)),Y(ivec2(x+1,p.y)),Y(ivec2(x+2,p.y)),Y(ivec2(x+3,p.y)));}else{int y=(p.y-s.y)*2;o=vec4(C(ivec2(x,y)),C(ivec2(x+2,y)));}}`,
      ),
    );
    g.linkProgram(p);
    if (!g.getProgramParameter(p, g.LINK_STATUS)) throw new Error(g.getProgramInfoLog(p));
    g.useProgram(p);
    g.uniform2i(g.getUniformLocation(p, "s"), W, H);
    g.bindTexture(g.TEXTURE_2D, g.createTexture());
    for (const [k, v] of [
      [g.TEXTURE_MIN_FILTER, g.NEAREST],
      [g.TEXTURE_MAG_FILTER, g.NEAREST],
      [g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE],
      [g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE],
    ])
      g.texParameteri(g.TEXTURE_2D, k, v);
    g.viewport(0, 0, W / 4, H * 1.5);
    g.disable(g.BLEND);
  }
  frame(cv, o) {
    const g = this.g,
      b = new Uint8Array(this.W * this.H * 1.5);
    g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false);
    g.pixelStorei(g.UNPACK_COLORSPACE_CONVERSION_WEBGL, g.NONE);
    g.texImage2D(g.TEXTURE_2D, 0, g.RGBA8, g.RGBA, g.UNSIGNED_BYTE, cv);
    g.drawArrays(g.TRIANGLES, 0, 3);
    g.readPixels(0, 0, this.W / 4, this.H * 1.5, g.RGBA, g.UNSIGNED_BYTE, b);
    return new VideoFrame(b, {
      format: "NV12",
      codedWidth: this.W,
      codedHeight: this.H,
      colorSpace: { primaries: "bt709", transfer: "bt709", matrix: "bt709", fullRange: false },
      transfer: [b.buffer],
      ...o,
    });
  }
  end() {
    const e = this.g.getExtension("WEBGL_lose_context");
    if (e) e.loseContext();
  }
}
function dialog(h) {
  const d = $("dlg"),
    R = d.querySelector(".row"),
    b = document.createElement("button");
  d.querySelector("h2").textContent = h;
  const p = d.querySelector("p"),
    g = d.querySelector("progress");
  g.hidden = false;
  g.value = 0;
  b.className = "btn";
  b.textContent = tr("Zrušit");
  R.innerHTML = "";
  R.append(b);
  const o = {
    stop: false,
    set: (v, s) => {
      g.value = v;
      p.textContent = s;
    },
    close: () => d.close(),
    btn: b,
  };
  b.onclick = () => (o.stop = true);
  d.oncancel = (e) => {
    e.preventDefault();
    o.stop = true;
  };
  p.textContent = tr("Chvilku…");
  d.showModal();
  return o;
}
// while the video is being saved, the map has the whole window and the settings are put away
function renderView() {
  const R = $("render"),
    [p, s, b] = ["progress", "span", "button"].map((k) => R.querySelector(k)),
    show = (on) => {
      document.body.classList.toggle("rendering", on);
      $("panel").inert = on;
      R.hidden = !on;
      scale();
    },
    o = {
      stop: false,
      set: (v, text) => {
        p.value = v;
        s.textContent = text;
      },
      close: () => show(false),
    };
  R.querySelector("b").textContent = tr("Ukládám video");
  b.disabled = false;
  b.onclick = () => {
    o.stop = true;
    b.disabled = true;
  };
  o.set(0, tr("Chvilku…"));
  show(true);
  return o;
}
async function saveVideo(range) {
  if (!("VideoEncoder" in window))
    return toast(tr("Tento prohlížeč neumí ukládat video. Otevřete editor v Chrome nebo Edge."), {
      bad: true,
      ms: 9000,
    });
  const F = film.plan,
    S = S_(),
    H = +S.res,
    W = (H * 16) / 9,
    fps = +S.fps,
    rate = Math.round((H > 1080 ? 60e6 : 20e6) * Math.sqrt(fps / 30)),
    name = fileName(S.title || P.name) + (H > 1080 ? " 4K" : "") + ".mp4";
  let stream = null;
  if (window.showSaveFilePicker && !film.noPick) {
    try {
      const h = await showSaveFilePicker({
        suggestedName: name,
        types: [{ description: "Video MP4", accept: { "video/mp4": [".mp4"] } }],
      });
      stream = await h.createWritable();
    } catch (e) {
      if (e.name === "AbortError") return;
      stream = null;
    }
  }
  setPlay(false);
  const back = [film.W, film.H, film.t],
    D = renderView(),
    lock = await (navigator.wakeLock ? navigator.wakeLock.request("screen").catch(() => null) : null);
  let enc = null,
    err = null,
    done = false,
    yuv = null;
  try {
    const cc = await codec(W, H, fps, rate);
    if (!cc) throw new UserError(tr("Počítač neumí v tomto rozlišení ukládat video. Zkuste Full HD."));
    try {
      yuv = new Yuv(W, H);
    } catch (e) {
      console.warn(e);
    }
    // Full HD is drawn larger and made smaller again: slopes and far mountains keep more detail than in the preview
    const fine = H === 1080 ? 1.5 : 1;
    setSize(W * fine, H * fine);
    const cv = new OffscreenCanvas(W, H),
      g = cv.getContext("2d", { alpha: false }),
      target = stream ? new FileSystemWritableFileStreamTarget(stream) : new ArrayBufferTarget(),
      mux = new Muxer({
        target,
        video: { codec: cc.k, width: W, height: H, frameRate: fps },
        fastStart: stream ? false : "in-memory",
        firstTimestampBehavior: "offset",
      });
    enc = new VideoEncoder({ output: (c, m) => mux.addVideoChunk(c, m), error: (e) => (err = e) });
    enc.configure(cc.c);
    const n0 = range ? Math.round(range[0] * fps) : 0,
      n1 = range ? Math.round(range[1] * fps) : Math.round(F.T * fps),
      t0 = performance.now();
    let slow = 0;
    for (let i = n0; i < n1; i++) {
      if (D.stop) break;
      if (err) throw err;
      const t = Math.min(F.T, i / fps);
      if (!(await settle(t, 25000)) && ++slow > 6)
        throw new UserError(tr("Mapa se nenačítá. Zkontrolujte internet a zkuste to znovu."));
      overlay(ctxO, t);
      g.fillStyle = "#9fb9cc";
      g.fillRect(0, 0, W, H);
      g.imageSmoothingQuality = "high";
      g.drawImage(film.map.getCanvas(), 0, 0, W, H);
      g.drawImage($("ov"), 0, 0, W, H);
      const o = { timestamp: Math.round(((i - n0) * 1e6) / fps), duration: Math.round(1e6 / fps) },
        f = yuv ? yuv.frame(cv, o) : new VideoFrame(cv, o);
      enc.encode(f, { keyFrame: (i - n0) % fps === 0 });
      f.close();
      while (enc.encodeQueueSize > 4) await pulse(2);
      if (i % 5 === 0) {
        const p = (i - n0 + 1) / (n1 - n0),
          e = (performance.now() - t0) / 1000,
          r = e / p - e;
        const pc = Math.round(p * 100);
        D.set(
          p,
          e > 4
            ? tr("{p} %, zbývá asi {r}. Okno nechte otevřené.", {
                p: pc,
                r: r > 90 ? Math.round(r / 60) + " min" : Math.max(1, Math.round(r)) + " s",
              })
            : tr("{p} %. Okno nechte otevřené.", { p: pc }),
        );
        await pulse(0);
      }
    }
    if (!D.stop) {
      D.set(1, tr("Dokončuji soubor…"));
      await enc.flush();
      if (err) throw err;
      mux.finalize();
      if (stream) await stream.close();
      else {
        const b = new Blob([target.buffer], { type: "video/mp4" });
        film.last = b;
        download(b, name);
      }
      done = true;
    }
  } catch (e) {
    console.error(e);
    toast(
      e instanceof UserError
        ? e.message
        : tr("Video se nepodařilo uložit. Zkuste Full HD nebo jiný prohlížeč (Chrome, Edge)."),
      { bad: true, ms: 9000 },
    );
  } finally {
    if (yuv) yuv.end();
    if (enc && enc.state !== "closed") enc.close();
    if (stream && !done)
      try {
        await stream.abort();
      } catch (_) {}
    if (lock) lock.release().catch(() => {});
    D.close();
    setSize(back[0], back[1]);
    show(back[2]);
    if (done) toast(tr("Video je uložené: {n}", { n: name }));
  }
  return done;
}
async function saveImage() {
  // the whole trip in one 4K picture
  setPlay(false);
  const back = [film.W, film.H, film.t],
    D = dialog(tr("Ukládám obrázek mapy"));
  try {
    setSize(3840, 2160);
    const F = film.plan,
      t = F.S.outro ? F.T - 0.8 : film.t;
    await settle(t, 40000);
    overlay(ctxO, t);
    const cv = new OffscreenCanvas(3840, 2160),
      g = cv.getContext("2d", { alpha: false });
    g.fillStyle = "#9fb9cc";
    g.fillRect(0, 0, 3840, 2160);
    g.drawImage(film.map.getCanvas(), 0, 0);
    g.drawImage($("ov"), 0, 0);
    const s = F.S.title || P.name;
    if (F.S.outro && s && !F.S.prof) {
      g.save();
      g.scale(1, 1);
      film.H = 2160;
      txt(
        g,
        s,
        170,
        VH - (F.S.sub ? 270 : 170),
        800,
        Math.min(170, (170 * 2300) / Math.max(2300, textW(s, 800, 170))),
        "#fff",
      );
      if (F.S.sub) txt(g, F.S.sub, 174, VH - 150, 600, 80, "#fff7e8");
      g.restore();
    }
    const b = await cv.convertToBlob({ type: "image/png" });
    film.lastPng = b;
    if (!D.stop) download(b, fileName(s) + ` ${tr("mapa")}.png`);
  } catch (e) {
    console.error(e);
    toast(tr("Obrázek se nepodařilo uložit."), { bad: true });
  } finally {
    D.close();
    setSize(...back.slice(0, 2));
    show(back[2]);
  }
}

export {
  BASES,
  S_,
  busy,
  ctxO,
  make,
  overlay,
  place,
  saveImage,
  saveVideo,
  scale,
  setPlay,
  setSize,
  settle,
  show,
  stopMaking,
};
