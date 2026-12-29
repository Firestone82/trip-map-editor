export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export async function getJson<T>(url: string, ms = 20000): Promise<T> {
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

export async function pool<T>(L: T[], n: number, f: (item: T) => Promise<void>) {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, L.length) }, async () => {
      while (i < L.length) await f(L[i++]);
    }),
  );
}
