import { ArrayBufferTarget, FileSystemWritableFileStreamTarget, Muxer } from "mp4-muxer";
import { $, download, toast } from "../core/dom.ts";
import { fileName } from "../core/text.ts";
import { VH } from "./camera.ts";
import { ctxO, pulse, scale, setPlay, setSize, settle, show } from "./film.ts";
import { textW } from "./labels.ts";
import { overlay, txt } from "./overlay.ts";
import { UserError, t as tr } from "../i18n.ts";
import { P, S_, film } from "../state.ts";

/* ---------- export ---------- */
async function codec(
  W: number,
  H: number,
  fps: number,
  rate: number,
): Promise<{ c: VideoEncoderConfig; k: "avc" | "vp9" | "av1" } | null> {
  const lv = H > 1080 ? (fps > 30 ? "34" : "33") : fps > 30 ? "2a" : "28";
  for (const hw of ["prefer-hardware", "no-preference"] as const)
    for (const p of ["6400", "4d00", "4200", "42e0"]) {
      const c: VideoEncoderConfig = {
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
  readonly W: number;
  readonly H: number;
  private readonly g: WebGL2RenderingContext;
  // picture -> NV12 in TV range (bt709), so televisions and editors show the same colours
  constructor(W: number, H: number) {
    this.W = W;
    this.H = H;
    const c = new OffscreenCanvas(W / 4, H * 1.5),
      g = c.getContext("webgl2", {
        alpha: true,
        antialias: false,
        premultipliedAlpha: false,
        preserveDrawingBuffer: true,
      });
    if (!g) throw new Error("webgl");
    this.g = g;
    const sh = (t: number, s: string) => {
        const x = g.createShader(t)!;
        g.shaderSource(x, s);
        g.compileShader(x);
        if (!g.getShaderParameter(x, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(x)!);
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
    if (!g.getProgramParameter(p, g.LINK_STATUS)) throw new Error(g.getProgramInfoLog(p)!);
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
  frame(cv: OffscreenCanvas, o: { timestamp: number; duration: number }) {
    const g = this.g,
      b = new Uint8Array(this.W * this.H * 1.5);
    g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false);
    g.pixelStorei(g.UNPACK_COLORSPACE_CONVERSION_WEBGL, g.NONE);
    g.texImage2D(g.TEXTURE_2D, 0, g.RGBA8, g.RGBA, g.UNSIGNED_BYTE, cv);
    g.drawArrays(g.TRIANGLES, 0, 3);
    g.readPixels(0, 0, this.W / 4, this.H * 1.5, g.RGBA, g.UNSIGNED_BYTE, b);
    const init: VideoFrameBufferInit & { transfer: ArrayBuffer[] } = {
      format: "NV12",
      codedWidth: this.W,
      codedHeight: this.H,
      colorSpace: { primaries: "bt709", transfer: "bt709", matrix: "bt709", fullRange: false },
      transfer: [b.buffer], // not in the types of TypeScript yet
      ...o,
    };
    return new VideoFrame(b, init);
  }
  end() {
    const e = this.g.getExtension("WEBGL_lose_context");
    if (e) e.loseContext();
  }
}
function dialog(h: string) {
  const d = $("dlg"),
    R = d.querySelector(".row")!,
    b = document.createElement("button");
  d.querySelector("h2")!.textContent = h;
  const p = d.querySelector("p")!,
    g = d.querySelector("progress")!;
  g.hidden = false;
  g.value = 0;
  b.className = "btn";
  b.textContent = tr("Zrušit");
  R.innerHTML = "";
  R.append(b);
  const o = {
    stop: false,
    set: (v: number, s: string) => {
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
    p = R.querySelector("progress")!,
    s = R.querySelector("span")!,
    b = R.querySelector("button")!,
    show = (on: boolean) => {
      document.body.classList.toggle("rendering", on);
      $("panel").inert = on;
      R.hidden = !on;
      scale();
    },
    o = {
      stop: false,
      set: (v: number, text: string) => {
        p.value = v;
        s.textContent = text;
      },
      close: () => show(false),
    };
  R.querySelector("b")!.textContent = tr("Ukládám video");
  b.disabled = false;
  b.onclick = () => {
    o.stop = true;
    b.disabled = true;
  };
  o.set(0, tr("Chvilku…"));
  show(true);
  return o;
}
export async function saveVideo(range?: [from: number, to: number]) {
  if (!("VideoEncoder" in window))
    return toast(tr("Tento prohlížeč neumí ukládat video. Otevřete editor v Chrome nebo Edge."), {
      bad: true,
      ms: 9000,
    });
  const F = film.plan!,
    S = S_(),
    H = +S.res,
    W = (H * 16) / 9,
    fps = +S.fps,
    rate = Math.round((H > 1080 ? 60e6 : 20e6) * Math.sqrt(fps / 30)),
    name = fileName(S.title || P.name) + (H > 1080 ? " 4K" : "") + ".mp4";
  let stream: FileSystemWritableFileStream | null = null;
  if (window.showSaveFilePicker) {
    try {
      const h = await window.showSaveFilePicker({
        suggestedName: name,
        types: [{ description: "Video MP4", accept: { "video/mp4": [".mp4"] } }],
      });
      stream = await h.createWritable();
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      stream = null;
    }
  }
  setPlay(false);
  const back = [film.W, film.H, film.t] as const,
    D = renderView(),
    lock = await (navigator.wakeLock ? navigator.wakeLock.request("screen").catch(() => null) : null);
  let enc: VideoEncoder | null = null,
    err: DOMException | null = null,
    done = false,
    yuv: Yuv | null = null;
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
      g = cv.getContext("2d", { alpha: false })!,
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
      g.drawImage(film.map!.getCanvas(), 0, 0, W, H);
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
        const b = new Blob([(target as ArrayBufferTarget).buffer], { type: "video/mp4" });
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
export async function saveImage() {
  // the whole trip in one 4K picture
  setPlay(false);
  const back = [film.W, film.H, film.t] as const,
    D = dialog(tr("Ukládám obrázek mapy"));
  try {
    setSize(3840, 2160);
    const F = film.plan!,
      t = F.S.outro ? F.T - 0.8 : film.t;
    await settle(t, 40000);
    overlay(ctxO, t);
    const cv = new OffscreenCanvas(3840, 2160),
      g = cv.getContext("2d", { alpha: false })!;
    g.fillStyle = "#9fb9cc";
    g.fillRect(0, 0, 3840, 2160);
    g.drawImage(film.map!.getCanvas(), 0, 0);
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
    if (!D.stop) download(b, fileName(s) + ` ${tr("mapa")}.png`);
  } catch (e) {
    console.error(e);
    toast(tr("Obrázek se nepodařilo uložit."), { bad: true });
  } finally {
    D.close();
    setSize(back[0], back[1]);
    show(back[2]);
  }
}
