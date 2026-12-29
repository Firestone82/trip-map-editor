import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibre } from "maplibre-gl";
import type { Camera, Plan } from "../types.ts";
import { RAD } from "../core/math.ts";
import { RED, colorOf } from "../core/transport.ts";
import { FL, VH, mpu } from "./camera.ts";
import { film } from "../state.ts";

type RGB = [number, number, number];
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

export class RouteLayer implements CustomLayerInterface {
  // the route as a crisp line that hides behind mountains
  readonly id = "route";
  readonly type = "custom";
  readonly renderingMode = "3d";
  /** the moment to draw */
  st: { c: Camera; t: number; km: number } | null = null;
  F!: Plan;
  private gl!: WebGL2RenderingContext;
  private p!: WebGLProgram;
  private u!: Record<string, WebGLUniformLocation | null>;
  private p2!: WebGLProgram;
  private u2!: WebGLUniformLocation | null;
  private vao!: WebGLVertexArrayObject;
  private v2!: WebGLVertexArrayObject;
  private b!: WebGLBuffer;
  private bc!: WebGLBuffer;
  private bq!: WebGLBuffer;
  private n = 0;
  onAdd(_map: MapLibre, context: WebGLRenderingContext | WebGL2RenderingContext) {
    const gl = (this.gl = context as WebGL2RenderingContext);
    const sh = (t: number, s: string) => {
        const x = gl.createShader(t)!;
        gl.shaderSource(x, s);
        gl.compileShader(x);
        if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)!);
        return x;
      },
      p = (this.p = gl.createProgram());
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)!);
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
  data(F: Plan) {
    this.F = F;
    const gl = this.gl;
    if (!gl) return;
    const n = F.U.length,
      a = new Float32Array(n * 6),
      c = new Float32Array(n * 3),
      rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as RGB;
    for (let i = 0; i < n; i++) {
      const u = Math.fround(F.U[i]),
        v = Math.fround(F.V[i]);
      a.set([u, F.U[i] - u, v, F.V[i] - v, F.Z[i], F.K[i]], i * 6);
    }
    for (let i = 0; i < n - 1; i++) c.set(rgb(F.S.colors ? colorOf(F.M[i + 1], F.S) : RED), i * 3);
    gl.bindVertexArray(this.vao);
    const at = (nm: string, s: number, st: number, of: number, dv: number) => {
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
  render(_gl: WebGLRenderingContext | WebGL2RenderingContext, o: CustomRenderMethodInput) {
    const gl = this.gl;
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
    const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as RGB,
      draw = (a: number, b: number, w: number, fn: number) => {
        gl.depthFunc(fn);
        gl.uniform2f(u.uS, a, b);
        gl.uniform1f(u.uHW, (w * k * thick) / 2);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.n);
      };
    const line = (a: number, b: number, w: number, col: RGB, mixc: number, fn: number) => {
        if (b <= a) return;
        gl.uniform1i(u.uM, 0);
        gl.uniform4f(u.uCol, ...col, mixc);
        gl.uniform1f(u.uO, 1);
        draw(a, b, w, fn);
      },
      W_: RGB = [1, 1, 1];
    gl.uniform1f(u.uFix, 1);
    // see-through line without darker joints: the shape is collected in the alpha channel, then coloured once
    const soft = (a: number, b: number, w: number, col: RGB, op: number, hole = 0) => {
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
      edge: RGB = [0.1, 0.14, 0.17],
      pale: RGB = lt ? [0.93, 0.95, 0.96] : W_,
      ahead = (a: number, b: number, op: number) => {
        if (op > 0.99) {
          line(a, b, lt ? 19 : 15, edge, 1, gl.LEQUAL);
          line(a, b, 8, pale, 1, gl.LEQUAL);
        } else {
          soft(a, b, lt ? 19 : 15, edge, op, 8);
          soft(a, b, 8, pale, op);
        }
      };
    const done = (a: number, b: number, op: number) => {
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
