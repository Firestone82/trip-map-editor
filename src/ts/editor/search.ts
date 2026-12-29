import type { LngLat } from "../types.ts";
import { getJson } from "../core/async.ts";
import { $ } from "../core/dom.ts";
import { esc } from "../core/text.ts";
import { fit, map } from "./map.ts";
import { addPoint } from "./trip.ts";
import { lang, t } from "../i18n.ts";
import { showTab } from "../film/settings.ts";
import { P } from "../state.ts";

/* ---------- searching places ---------- */
interface Found {
  n: string;
  s: string;
  ll: LngLat;
}
async function geocode(q: string): Promise<Found[]> {
  const m = q.trim().match(/^(-?\d+[.,]?\d*)\s*°?\s*[NS]?\s*[,; ]\s*(-?\d+[.,]?\d*)\s*°?\s*[EW]?$/i);
  if (m) {
    const la = +m[1].replace(",", "."),
      lo = +m[2].replace(",", ".");
    if (Math.abs(la) <= 85 && Math.abs(lo) <= 180) return [{ n: "", s: `${la}, ${lo}`, ll: [lo, la] }];
  }
  const b = map.getBounds(),
    vb = [b.getWest(), b.getNorth(), b.getEast(), b.getSouth()].map((v) => v.toFixed(3)).join(",");
  const T: (() => Promise<Found[]>)[] = [
    async () =>
      (
        await getJson<{ name?: string; display_name: string; lon: string; lat: string }[]>(
          `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=7&accept-language=${lang}&viewbox=${vb}&q=${encodeURIComponent(q)}`,
          9000,
        )
      ).map((x) => {
        const a = x.display_name.split(", ");
        return { n: x.name || a[0], s: a.slice(1).join(", "), ll: [+x.lon, +x.lat] };
      }),
    async () =>
      (
        await getJson<{
          features: { properties: Record<string, string | undefined>; geometry: { coordinates: LngLat } }[];
        }>(`https://photon.komoot.io/api/?limit=7&q=${encodeURIComponent(q)}`, 9000)
      ).features.map((f) => ({
        n: f.properties.name || f.properties.street || "",
        s: [f.properties.city, f.properties.county, f.properties.country].filter(Boolean).join(", "),
        ll: f.geometry.coordinates,
      })),
    async () =>
      (
        (
          await getJson<{
            results?: { name: string; admin1?: string; country?: string; longitude: number; latitude: number }[];
          }>(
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
/** The search field and the list of places found. */
export function initSearch() {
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
    if (!$("find").contains(e.target as Node)) $("hits").hidden = true;
  });
  $("q").onkeydown = (e) => {
    if (e.key === "Escape") $("hits").hidden = true;
  };
}
