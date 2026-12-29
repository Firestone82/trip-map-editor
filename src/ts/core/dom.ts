import ICONS from "virtual:icons";

/** Elements of the page by id. Ids that are not listed here are plain HTML elements. */
interface PageElements {
  name: HTMLInputElement;
  tabTrip: HTMLButtonElement;
  tabFilm: HTMLButtonElement;
  find: HTMLFormElement;
  q: HTMLInputElement;
  open: HTMLButtonElement;
  save: HTMLButtonElement;
  gpx: HTMLButtonElement;
  file: HTMLInputElement;
  sBase: HTMLSelectElement;
  go: HTMLButtonElement;
  mp4: HTMLButtonElement;
  png: HTMLButtonElement;
  trails: HTMLInputElement;
  undo: HTMLButtonElement;
  redo: HTMLButtonElement;
  clear: HTMLButtonElement;
  ov: HTMLCanvasElement;
  play: HTMLButtonElement;
  seek: HTMLInputElement;
  dlg: HTMLDialogElement;
}
type PlainId =
  | "panel"
  | "paneTrip"
  | "paneFilm"
  | "hits"
  | "modes"
  | "trip"
  | "hint"
  | "sum"
  | "km"
  | "viewNote"
  | "camNote"
  | "rowBear"
  | "cols"
  | "colReset"
  | "footFilm"
  | "tools"
  | "bases"
  | "start"
  | "s1"
  | "s2"
  | "s3"
  | "film"
  | "view"
  | "stage"
  | "busy"
  | "loading"
  | "time"
  | "render"
  | "menu"
  | "toast"
  | "drop";
export function $<K extends keyof PageElements>(id: K): PageElements[K];
export function $(id: PlainId): HTMLElement;
export function $(id: string): HTMLElement {
  return document.getElementById(id)!;
}
export const icon = (n: string) => {
  const i = ICONS[n];
  return `<svg class="i" viewBox="0 0 ${i[0]} ${i[1]}" aria-hidden="true"><path d="${i[2]}"/></svg>`;
};
/* messages */
interface ToastOptions {
  bad?: boolean;
  ms?: number;
  /** button with an action */
  act?: string;
  fn?: () => void;
}
let toastT: ReturnType<typeof setTimeout> | undefined;
export function toast(s: string, o: ToastOptions = {}) {
  const t = $("toast"),
    b = t.querySelector("button")!;
  clearTimeout(toastT);
  t.hidden = false;
  t.className = o.bad ? "bad" : "";
  t.querySelector("span")!.textContent = s;
  b.hidden = !o.act;
  if (o.act) {
    b.textContent = o.act;
    b.onclick = () => {
      t.hidden = true;
      o.fn?.();
    };
  }
  toastT = setTimeout(() => (t.hidden = true), o.ms || (o.act ? 9000 : 4500));
}
/** Question with a button for every answer; null when the dialog is closed without one. */
export function ask(h: string, p: string, L: [value: string, text: string][]) {
  return new Promise<string | null>((r) => {
    const d = $("dlg"),
      R = d.querySelector(".row")!;
    d.querySelector("h2")!.textContent = h;
    d.querySelector("p")!.textContent = p;
    d.querySelector("progress")!.hidden = true;
    R.innerHTML = "";
    L.forEach(([v, n]) => {
      const b = document.createElement("button");
      b.className = "btn";
      b.textContent = n;
      b.onclick = () => {
        d.close();
        r(v);
      };
      R.append(b);
    });
    d.oncancel = () => r(null);
    d.showModal();
  });
}
export function download(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
