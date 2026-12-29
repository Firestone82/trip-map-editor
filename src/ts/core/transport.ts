import type { FilmSettings, Mode } from "../types.ts";

interface Transport {
  /** name and the form used in the film, both in Czech */
  n: string;
  hud: string;
  /** colour of the vehicle and its path */
  c: string;
  ic: string;
  /** how much film time a km gets */
  w: number;
  /** routing profiles */
  osrm?: string;
  brouter?: string;
}
export const MODES: Record<Mode, Transport> = {
  car: { n: "Auto", hud: "autem", c: "#d7263d", ic: "car-side", w: 1, osrm: "car", brouter: "car-fast" },
  moto: { n: "Motorka", hud: "na motorce", c: "#f28c00", ic: "motorcycle", w: 1.15, osrm: "car", brouter: "car-fast" },
  bus: { n: "Autobus", hud: "autobusem", c: "#8a5a2b", ic: "bus", w: 1, osrm: "car", brouter: "car-fast" },
  bike: { n: "Kolo", hud: "na kole", c: "#c2187a", ic: "bicycle", w: 1.5, osrm: "bike", brouter: "trekking" },
  walk: {
    n: "Pěšky",
    hud: "pěšky",
    c: "#1a8054",
    ic: "person-hiking",
    w: 2.1,
    osrm: "foot",
    brouter: "hiking-mountain",
  },
  train: { n: "Vlak", hud: "vlakem", c: "#33404a", ic: "train", w: 1.05, brouter: "rail" },
  cable: { n: "Lanovka", hud: "lanovkou", c: "#1c54b0", ic: "cable-car", w: 2 },
  boat: { n: "Loď", hud: "lodí", c: "#0aa3b5", ic: "ship", w: 1.6, brouter: "river" },
  plane: { n: "Letadlo", hud: "letadlem", c: "#6b3fa0", ic: "plane", w: 0.5 },
};
export const RED = "#d7263d",
  colorOf = (m: Mode, set?: Partial<FilmSettings>) => set?.col?.[m] || MODES[m].c,
  light = (h: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    return r * 0.3 + g * 0.59 + b * 0.11 > 165;
  };
export const STOP_ICONS = [
  "location-dot",
  "house",
  "flag-checkered",
  "mountain",
  "utensils",
  "camera",
  "church",
  "chess-rook",
  "bed",
  "beer-mug-empty",
  "water",
  "person-swimming",
  "tree",
  "landmark",
  "star",
  "square-parking",
  "motorcycle",
  "train",
  "cable-car",
  "bus",
  "ship",
  "plane",
  "bicycle",
  "person-hiking",
  "music",
];
