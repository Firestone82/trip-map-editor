/* ---------- shared state: the trip, the editor and the film ---------- */
const EMPTY = () => ({ v: 1, name: "", pts: [], legs: [], set: {} });
// the trip: points pts[0..n], leg i joins pts[i] and pts[i+1], set = settings of the film
const P = EMPTY();
function setTrip(o) {
  for (const k of Object.keys(P)) delete P[k];
  Object.assign(P, EMPTY(), JSON.parse(JSON.stringify(o)));
  P.set = P.set || {};
  for (const q of P.pts) if (q.pause === 1.2 || q.pause === undefined) q.pause = null;
}
const ui = { mode: "car", base: "map", sel: null }; // transport of the next leg, background map, id of the point where the chosen part starts
const film = {
  map: null,
  plan: null,
  t: 0,
  play: false,
  auto: true,
  stale: true,
  W: 1920,
  H: 1080,
  layer: null,
  lod: [9.314, 3],
};

export { P, film, setTrip, ui };
