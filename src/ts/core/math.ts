export const RAD = Math.PI / 180;
export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v)),
  lerp = (a: number, b: number, t: number) => a + (b - a) * t,
  ss = (t: number, a: number, b: number) => {
    const u = clamp((t - a) / (b - a || 1e-9), 0, 1);
    return u * u * (3 - 2 * u);
  },
  smoother = (u: number) => {
    u = clamp(u, 0, 1);
    return u * u * u * (u * (6 * u - 15) + 10);
  };
export function gauss(a: ArrayLike<number>, sg: number): Float64Array<ArrayBuffer> {
  // smoothing with held ends
  if (sg < 0.3) return Float64Array.from(a);
  const r = Math.ceil(sg * 3),
    k: number[] = [];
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
