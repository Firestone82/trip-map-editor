import type { BaseMap, FilmSettings, FilmState, Mode, Trip } from "./types.ts";

/* ---------- shared state: the trip, the editor and the film ---------- */
const EMPTY = (): Trip => ({ v: 1, name: "", pts: [], legs: [], set: {} });
export const P = EMPTY();
export function setTrip(o: Partial<Trip>) {
  for (const k of Object.keys(P)) delete (P as Partial<Trip>)[k as keyof Trip];
  Object.assign(P, EMPTY(), JSON.parse(JSON.stringify(o)));
  P.set = P.set || {};
  for (const q of P.pts) if (q.pause === 1.2 || q.pause === undefined) q.pause = null;
}
export const ui: {
  /** transport of the next leg */
  mode: Mode;
  base: BaseMap;
  /** id of the point where the chosen part starts */
  sel: string | null;
} = { mode: "car", base: "map", sel: null };

/** Film settings before the user changes anything. */
const AUTO: FilmSettings = {
  title: "",
  sub: "",
  base: "esri",
  len: 0,
  dist: 0,
  pitch: 60,
  ex: 1.3,
  cam: "follow",
  bear: "auto",
  view: "focus",
  wait: 1.5,
  line: 1,
  col: null,
  km: true,
  alt: null,
  prof: null,
  towns: true,
  border: true,
  ahead: true,
  colors: true,
  intro: true,
  outro: true,
  credit: true,
  res: "1080",
  fps: "30",
};
export const S_ = (): FilmSettings => ({ ...AUTO, ...P.set });

export const film: FilmState = {
  map: null,
  plan: null,
  layer: null,
  t: 0,
  play: false,
  auto: true,
  stale: true,
  resume: false,
  W: 1920,
  H: 1080,
  lod: [9.314, 3],
  key: "",
  op: 1,
};
