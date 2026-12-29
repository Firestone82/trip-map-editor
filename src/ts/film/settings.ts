import type { FilmSettings, Mode } from "../types.ts";
import { $, icon } from "../core/dom.ts";
import { MODES, colorOf } from "../core/transport.ts";
import { closePop, drawList, drawMarks } from "../editor/edit.ts";
import { drawTrip, map } from "../editor/map.ts";
import { store } from "../editor/trip.ts";
import { locale, t } from "../i18n.ts";
import { P, S_, film } from "../state.ts";
import { busy, make, scale, setPlay, show, stopMaking } from "./film.ts";
import { BASES } from "./style.ts";

// fields of the panel; data-s = name of the setting
type Field = HTMLInputElement | HTMLSelectElement;
const settingFields = () => document.querySelectorAll<Field>("[data-s]"),
  isCheckbox = (e: Field) => e.type === "checkbox";

/* tabs */
export function showTab(w: "trip" | "film") {
  const f = w === "film";
  $("tabTrip").setAttribute("aria-selected", String(!f));
  $("tabFilm").setAttribute("aria-selected", String(f));
  $("paneTrip").hidden = f;
  $("paneFilm").hidden = !f;
  $("go").hidden = f;
  $("footFilm").hidden = !f;
  $("film").hidden = !f;
  $("tools").hidden = f;
  if (!f) {
    stopMaking();
    busy(null);
    clearTimeout(setT);
    if (film.plan) setPlay(false);
    map.resize();
    return;
  }
  closePop();
  scale();
  if (film.stale || !film.plan) make();
}
/* settings */
// value of a slider as a text
const OUT: Record<string, (v: number) => string> = {
  len: (v) => `${Math.round(v)} s`,
  dist: (v) => t(v === 0 ? "běžná" : v < 0 ? "blíž" : "dál"),
  pitch: (v) => `${v}°`,
  ex: (v) => `${v.toLocaleString(locale, { minimumFractionDigits: 1 })}×`,
  wait: (v) => `${v.toLocaleString(locale)} s`,
  line: (v) => `${Math.round(v * 100)} %`,
};
export function fillSettings() {
  const S = { ...S_() };
  if (film.plan) {
    S.alt = film.plan.S.alt;
    S.prof = film.plan.S.prof;
    if (!S.len) S.len = film.plan.autoLen;
  }
  settingFields().forEach((e) => {
    const k = e.dataset.s as keyof FilmSettings,
      v = S[k];
    if (isCheckbox(e)) (e as HTMLInputElement).checked = !!v;
    else if (document.activeElement !== e || e.type === "range") e.value = String(v);
    if (e.type === "range") e.nextElementSibling!.textContent = OUT[k](Number(v));
  });
  document
    .querySelectorAll<HTMLElement>("[data-seg]")
    .forEach((g) =>
      g
        .querySelectorAll("button")
        .forEach((b) =>
          b.setAttribute("aria-pressed", String(String(S[g.dataset.seg as keyof FilmSettings]) === b.dataset.v)),
        ),
    );
  $("rowBear").hidden = S.cam === "chase";
  const free = S.bear === "auto";
  $("camNote").textContent = {
    still: t("Každý úsek je vidět celý v jednom záběru."),
    follow: free ? t("Jede s trasou, a když ji kryje hora, otočí se.") : t("Jede s trasou, krátké úseky zblízka."),
    chase: t("Letí nízko za vozidlem a zatáčí s ním."),
  }[S.cam];
  $("viewNote").textContent = t(
    {
      all: "Ujetá trasa zůstává na mapě.",
      focus: "Předchozí úsek slabě, starší jsou skryté.",
      part: "Jen úsek, který se právě jede.",
    }[S.view],
  );
  const L = [...new Set(P.legs.map((l) => l.mode))],
    c = $("cols");
  c.innerHTML = L.map(
    (m) =>
      `<label><input type="color" data-m="${m}" value="${colorOf(m, S)}">${icon(MODES[m].ic)}<span>${t(MODES[m].n)}</span></label>`,
  ).join("");
  c.querySelectorAll("input").forEach(
    (i) => (i.onchange = () => change("col", { ...(P.set.col || {}), [i.dataset.m!]: i.value })),
  );
  $("colReset").hidden = !P.set.col;
}
let setT: ReturnType<typeof setTimeout> | undefined;
function change<K extends keyof FilmSettings>(k: K, v: FilmSettings[K], from?: HTMLElement | null) {
  P.set = { ...P.set, [k]: v };
  store();
  fillSettings();
  if (k === "col") refreshColors();
  if (k === "res" || k === "fps") return;
  if (["title", "sub", "km", "alt", "prof", "credit", "ahead", "line"].includes(k) && film.plan && !film.stale) {
    film.plan.S[k] = v;
    if (!film.play) show(film.t);
    return;
  }
  // the film is made again; until then the option, the picture and the button below show that it is on the way
  film.stale = true;
  if ($("film").hidden) return;
  if (from) from.classList.add("wait");
  film.resume = film.resume || film.play;
  setPlay(false);
  stopMaking();
  busy(t("Připravuji animaci…"));
  clearTimeout(setT);
  setT = setTimeout(() => make(true), from && from.querySelector("input[type=range]") ? 350 : 0);
}
const refreshColors = () => {
  document
    .querySelectorAll<HTMLElement>("#modes button")
    .forEach((b) => b.style.setProperty("--c", colorOf(b.dataset.m as Mode, P.set)));
  drawTrip();
  drawList();
  drawMarks();
};
/** Connects the tabs and the panel with film settings. */
export function initSettings() {
  $("tabTrip").onclick = () => showTab("trip");
  $("tabFilm").onclick = $("go").onclick = () => showTab("film");
  $("sBase").innerHTML = Object.entries(BASES)
    .map(([k, b]) => `<option value="${k}">${t(b.n)}</option>`)
    .join("");
  settingFields().forEach((e) => {
    e.addEventListener(isCheckbox(e) || e.tagName === "SELECT" ? "change" : "input", () =>
      change(
        e.dataset.s as keyof FilmSettings,
        isCheckbox(e) ? (e as HTMLInputElement).checked : e.type === "range" ? +e.value : e.value,
        e.closest<HTMLElement>(".sl, .ck, .f"),
      ),
    );
  });
  document.querySelectorAll<HTMLElement>("[data-seg]").forEach(
    (g) =>
      (g.onclick = (e) => {
        const b = (e.target as Element).closest("button");
        if (b && b.getAttribute("aria-pressed") !== "true")
          change(g.dataset.seg as keyof FilmSettings, b.dataset.v!, g);
      }),
  );
  $("colReset").onclick = () => change("col", null);
}
