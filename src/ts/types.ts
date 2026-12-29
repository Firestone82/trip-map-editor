import type * as maplibregl from "maplibre-gl";
import type { RouteLayer } from "./film/route-layer.ts";

/* ---------- the trip ---------- */
export type LngLat = [lng: number, lat: number];
export type XY = [x: number, y: number];
export type Rect = [left: number, top: number, right: number, bottom: number];

export type Mode = "car" | "moto" | "bus" | "bike" | "walk" | "train" | "cable" | "boat" | "plane";
export type BaseMap = "map" | "topo" | "air";
export type LegState = "wait" | "ok" | "fail";

export interface Point {
  id: string;
  ll: LngLat;
  name: string;
  /** a real stop with a label, not only a bend of the route */
  stop: boolean;
  /** Font Awesome icon */
  ic: string;
  /** seconds of waiting; null = by the film settings */
  pause: number | null;
}

/** The way between two neighbouring points. */
export interface Leg {
  id: string;
  mode: Mode;
  /** the way itself; null before the first search */
  g: LngLat[] | null;
  st: LegState;
  km: number;
  /** a straight line drawn off the roads */
  free?: boolean;
  /** a recorded line from a file */
  track?: boolean;
  /** the latest search; answers to older ones are ignored */
  tok?: string;
}

export type Colors = Partial<Record<Mode, string>>;

export interface FilmSettings {
  title: string;
  sub: string;
  base: string;
  /** seconds; 0 = counted from the trip */
  len: number;
  dist: number;
  pitch: number;
  /** exaggeration of heights */
  ex: number;
  cam: "still" | "follow" | "chase";
  /** degrees or "auto" */
  bear: string;
  view: "all" | "focus" | "part";
  wait: number;
  line: number;
  col: Colors | null;
  km: boolean;
  /** null = decided by the trip */
  alt: boolean | null;
  prof: boolean | null;
  towns: boolean;
  border: boolean;
  ahead: boolean;
  colors: boolean;
  intro: boolean;
  outro: boolean;
  credit: boolean;
  res: string;
  fps: string;
}

/** Points pts[0..n]; leg i joins pts[i] and pts[i+1]; set = changed film settings. */
export interface Trip {
  v: number;
  name: string;
  pts: Point[];
  legs: Leg[];
  set: Partial<FilmSettings>;
}

/* ---------- the film ---------- */
/** Height of the drawn terrain at a place in map units. */
export type Height = (u: number, v: number) => number;

/** A place in map units (web mercator 0..1) with a height in metres. */
export interface Spot {
  u: number;
  v: number;
  z: number;
}

/** Looks at u, v, el from the distance D; b = bearing, p = tilt in degrees. */
export interface Camera {
  u: number;
  v: number;
  el: number;
  D: number;
  b: number;
  p: number;
}

export interface FilmCamera extends Camera {
  /** 0 = view of a part, 1 = view of the whole trip */
  o: number;
  h: Height;
}

export interface FilmLeg {
  mode: Mode;
  k0: number;
  k1: number;
  i0: number;
  i1: number;
  step: number;
  /** zoom of the height tiles */
  z: number;
}

/** One means of transport inside a part. */
export interface Piece {
  mode: Mode;
  k0: number;
  k1: number;
  w: number;
  /** seconds of the film */
  T: number;
}

/** The way from stop to stop. */
export interface Part {
  k0: number;
  k1: number;
  i0: number;
  i1: number;
  from: Stop | null;
  to: Stop | null;
  pieces: Piece[];
  pause: number;
  /** direction of the camera: first choice and the final one */
  b0: number;
  b: number;
  /** picture that holds the whole part */
  fit: Camera;
  c: Camera;
  /** 0 = the picture stands, 1 = the camera travels with the vehicle */
  w: number;
  D: number;
  h: Height;
  /** price of every direction in TURNS */
  hid?: number[];
  wait: number;
  move: number;
  t0: number;
  t1: number;
  end: number;
  m0: number;
  m1: number;
  /** film time -> kilometre */
  f: (x: number) => number;
  /** where the labels sit during this part */
  of: Map<Stop, XY>;
}

/** A place of the trip with a label. */
export interface Stop extends Spot {
  name: string;
  ic: string;
  k: number;
  visits: { k: number; t: number }[];
  first: boolean;
  last: boolean;
  t: number;
  /** label position in the opening and closing view, and whether there is room for it */
  o1: XY;
  o2: XY;
  o1v: boolean;
  o2v: boolean;
  on: Float32Array | null;
  vis: number;
  w?: number;
}

/** Name of a town, mountain or lake near the route. */
export interface PlaceName extends Spot {
  n: string;
  sub: string;
  kind: "town" | "peak" | "water";
  ele: number;
  /** the lower, the more important */
  pr: number;
  /** metres from which it is seen */
  far: number;
  on: Float32Array;
  w: number;
  r: (x: number, y: number) => Rect;
  vis: number;
}

export interface RoutePlace extends Spot {
  i: number;
  t: number;
  alt: number;
  m: Mode;
}

export interface RouteLine {
  kind: "ahead" | "done";
  a: number;
  b: number;
  o: number;
}

/** One value for every moment of the film. */
export type CameraPath = Record<keyof Camera, Float64Array>;

/** The whole film: everything needed to draw any moment of it. */
export interface Plan {
  S: FilmSettings;
  P: Trip;
  /** route points: map units, kilometre, transport, drawn height, real height */
  U: number[];
  V: number[];
  K: number[];
  M: Mode[];
  Z: Float64Array;
  alt: Float64Array;
  legs: FilmLeg[];
  km: number;
  ex: number;
  at: (km: number) => RoutePlace;
  box: Rect;
  h: Height;
  parts: Part[];
  pieces: Piece[];
  over: Camera;
  autoLen: number;
  /** length in seconds, end of the opening view, start of the closing view */
  T: number;
  t1: number;
  t2: number;
  partAt: (x: number) => number;
  kmAt: (x: number) => number;
  turnOver: (x: number) => { i: number; x: number };
  stops: Stop[];
  s: Float64Array;
  pitch: number;
  oi: Float64Array;
  cam: (x: number) => FilmCamera;
  lines: (t: number, km: number) => RouteLine[];
  names: PlaceName[];
  /** seconds between two values of Stop.on and PlaceName.on */
  sdt: number;
  ndt: number;
  up: number;
  down: number;
  by: [Mode, number][];
  /** lowest height and range of the height profile */
  pf?: [number, number];
}

/** Lets the page draw during long counting. */
export type Breath = () => Promise<void>;

export interface FilmState {
  map: maplibregl.Map | null;
  plan: Plan | null;
  layer: RouteLayer | null;
  t: number;
  play: boolean;
  /** play as soon as the film is ready */
  auto: boolean;
  /** the trip or the settings have changed since the film was planned */
  stale: boolean;
  /** play again after the film is planned */
  resume: boolean;
  W: number;
  H: number;
  lod: [number, number];
  /** settings the film map was opened with */
  key: string;
  /** opacity of the near aerial pictures */
  op: number;
}
