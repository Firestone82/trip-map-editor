/* ---------- Czech and English texts: the source texts are Czech, this is the English dictionary ---------- */
const LANG_KEY = "mapa-a-trasa-lang";
export const lang = (() => {
  let l: string | null = null;
  try {
    l = localStorage.getItem(LANG_KEY);
  } catch (_) {}
  return l || ((navigator.language || "").toLowerCase().match(/^(cs|sk)/) ? "cs" : "en");
})();
export const locale = lang === "cs" ? "cs-CZ" : "en-GB";
export const EN: Record<string, string> = {
  "Mapa a trasa": "Map and route",
  "Název cesty": "Trip name",
  Cesta: "Trip",
  "Mapa a animace": "Map and animation",
  "Najděte místo a přidejte ho do cesty": "Find a place and add it to the trip",
  "Najít místo": "Find a place",
  Hledat: "Search",
  "Doprava na dalším úseku": "Transport on the next part",
  "Klikněte do mapy": "Click the map",
  "a přidejte začátek, pak další body. Cesta se sama povede po silnicích, cyklotrasách nebo stezkách.":
    "to add the start, then more points. The route follows roads, cycle routes or paths by itself.",
  "Klikněte na trasu": "Click the route",
  "a úsek se ukáže vlevo. Tažením trasy ji povedete jinudy.":
    "to find that part on the left. Drag the route to lead it another way.",
  "Pravým tlačítkem": "Right-click",
  "na trase přidáte zastávku nebo úsek smažete.": "the route to add a stop or delete that part.",
  "Shift + klik": "Shift + click",
  "nakreslí rovný úsek mimo cesty.": "draws a straight part off the roads.",
  Otevřít: "Open",
  Uložit: "Save",
  "Otevřít umí uloženou cestu i GPX nebo KML z Mapy.com, hodinek nebo telefonu.":
    "Opens a saved trip as well as GPX or KML from Mapy.com, a watch or a phone.",
  Nadpis: "Title",
  "podle názvu cesty": "same as the trip name",
  "Pod nadpisem": "Subtitle",
  "např. datum nebo firma": "e.g. a date",
  Podklad: "Background",
  Délka: "Length",
  Vzdálenost: "Distance",
  Sklon: "Tilt",
  "Výška hor": "Mountain height",
  Kamera: "Camera",
  Přehled: "Overview",
  "Podél trasy": "Follow route",
  "Za vozidlem": "Behind vehicle",
  "podle terénu": "by the terrain",
  "Každý úsek je vidět celý v jednom záběru.": "Each part in one picture.",
  "Jede s trasou, a když ji kryje hora, otočí se.": "Rides along, turns when a mountain is in the way.",
  "Jede s trasou, krátké úseky zblízka.": "Rides along, close up on short parts.",
  "Letí nízko za vozidlem a zatáčí s ním.": "Flies low behind the vehicle, turns with it.",
  "Připravuji animaci…": "Preparing the animation…",
  "Hledám nejlepší pohled…": "Finding the best view…",
  "Pohled na": "Facing",
  sever: "north",
  severovýchod: "north-east",
  východ: "east",
  jihovýchod: "south-east",
  jih: "south",
  jihozápad: "south-west",
  západ: "west",
  severozápad: "north-west",
  "Ukázat trasu": "Show the route",
  "Celá cesta": "Whole trip",
  "Aktuální úsek": "Focus current",
  "Odkud kam": "From – to",
  "Ujetá trasa zůstává na mapě.": "Everything travelled stays on the map.",
  "Předchozí úsek slabě, starší jsou skryté.": "Previous part faint, older ones hidden.",
  "Jen úsek, který se právě jede.": "Only the part being travelled.",
  "Čekat na zastávce": "Wait at each stop",
  "Kamera se mezitím přesune k dalšímu úseku.": "Meanwhile the camera moves to the next part.",
  "Ujeté kilometry": "Kilometres travelled",
  "Nadmořská výška": "Altitude",
  "Výškový profil": "Elevation profile",
  "Názvy měst, hor a jezer": "Names of towns, peaks and lakes",
  "Hranice států": "Country borders",
  "Trasa předem tence": "Route ahead as a thin line",
  "Barva trasy podle dopravy": "Route colour by transport",
  "Na začátku pohled na celou cestu": "Start with a view of the whole trip",
  "Na konci pohled na celou cestu": "End with a view of the whole trip",
  "Zdroje map v rohu": "Map credits in the corner",
  "Tloušťka trasy": "Line thickness",
  "Barvy dopravy": "Transport colours",
  "Původní barvy": "Original colours",
  Rozlišení: "Resolution",
  "Snímků za s": "Frames per s",
  "Vytvořit mapu a trasu": "Create map and route",
  "Uložit video": "Save video",
  "Uložit obrázek mapy": "Save map picture",
  Mapa: "Map",
  Turistická: "Hiking",
  Letecká: "Aerial",
  "Značené trasy": "Marked trails",
  Zpět: "Undo",
  "Zpět (Ctrl+Z)": "Undo (Ctrl+Z)",
  Znovu: "Redo",
  "Znovu (Ctrl+Y)": "Redo (Ctrl+Y)",
  "Smazat celou cestu": "Delete the whole trip",
  "Kudy vede cesta?": "Where does the trip go?",
  "Klikněte do mapy na začátek, najděte místo vlevo, nebo otevřete GPX z hodinek či Mapy.com.":
    "Click the map where it starts, find a place on the left, or open a GPX file from a watch or Mapy.com.",
  "Kliknout do mapy": "Click the map",
  "Otevřít GPX": "Open GPX",
  "Ukázková cesta": "Sample trip",
  Přehrát: "Play",
  Zastavit: "Pause",
  Čas: "Time",
  "Pusťte soubor a trasa se otevře": "Drop the file to open the route",
  Auto: "Car",
  Motorka: "Motorcycle",
  Autobus: "Bus",
  Kolo: "Bike",
  Pěšky: "Walk",
  Vlak: "Train",
  Lanovka: "Cable car",
  Loď: "Boat",
  Letadlo: "Plane",
  autem: "by car",
  "na motorce": "by motorcycle",
  autobusem: "by bus",
  "na kole": "by bike",
  pěšky: "on foot",
  vlakem: "by train",
  lanovkou: "by cable car",
  lodí: "by boat",
  letadlem: "by plane",
  Začátek: "Start",
  Cíl: "End",
  Zastávka: "Stop",
  Doprava: "Transport",
  "Značka a pauza": "Icon and wait",
  "Smazat bod": "Delete point",
  Smazat: "Delete",
  "{a}: název": "{a}: name",
  "hledám cestu…": "finding the way…",
  "nenalezeno, rovně": "not found, straight",
  "Táhněte jinam, pravým tlačítkem ho smažete": "Drag to move, right-click to delete",
  "Název zastávky": "Stop name",
  Čekat: "Wait",
  "s, prázdné = podle nastavení": "s, empty = as in the settings",
  Hotovo: "Done",
  "Přidat zastávku tady": "Add a stop here",
  "Smazat tento úsek": "Delete this part",
  "Upravit zastávku": "Edit stop",
  "Udělat z bodu zastávku": "Turn into a stop",
  "Úsek je smazaný.": "The part is deleted.",
  Vrátit: "Undo",
  "Cesta je smazaná.": "The trip is deleted.",
  "Bez internetu cestu nenajdu. Úsek je zatím rovně.":
    "No internet, so the way can't be found. The part is straight for now.",
  "{m}: cestu se tu nepodařilo najít, úsek je zatím rovně.": "{m}: no way found here, the part is straight for now.",
  "Zkusit znovu": "Try again",
  "Hledám…": "Searching…",
  "Nic jsem nenašel. Zkuste přidat město nebo zemi.": "Nothing found. Try adding a town or country.",
  souřadnice: "coordinates",
  "Hledání teď neodpovídá. Zkontrolujte internet, nebo klikněte přímo do mapy.":
    "Search isn't answering. Check the internet, or click the map instead.",
  "V souboru není žádná trasa.": "There is no route in the file.",
  "Soubor se nedá přečíst.": "The file can't be read.",
  "Otevřít novou trasu?": "Open a new route?",
  "V mapě už jedna cesta je.": "There is already a trip on the map.",
  "Připojit na konec": "Add to the end",
  Nahradit: "Replace",
  Trasa: "Route",
  "Nejdřív přidejte body cesty.": "Add some points first.",
  "Nejdřív přidejte aspoň dva body.": "Add at least two points first.",
  "Klikněte na místo, kde cesta začíná.": "Click the place where the trip starts.",
  "Editor potřebuje novější prohlížeč s 3D grafikou. Otevřete ho v aktuálním Chrome nebo Edge.":
    "The editor needs a newer browser with 3D graphics. Open it in a current Chrome or Edge.",
  "Letecká, celý svět": "Aerial, worldwide",
  "Letecká, Česko nejostřeji": "Aerial, sharpest in Czechia",
  "Letecká, Rakousko nejostřeji": "Aerial, sharpest in Austria",
  "Satelitní bez mraků, pro velké vzdálenosti": "Satellite without clouds, for long distances",
  "Kreslená mapa": "Drawn map",
  výšky: "heights",
  "m n. m.": "m a.s.l.",
  běžná: "normal",
  blíž: "closer",
  dál: "farther",
  "Načítám výšky terénu…": "Loading terrain heights…",
  "Hledám města, hory a jezera…": "Looking up towns, peaks and lakes…",
  "Připravuji mapu…": "Preparing the map…",
  "Dohledávám cestu…": "Finding the way…",
  "Načítám mapu…": "Loading the map…",
  "Cesta se pořád hledá. Zkuste to za chvíli.": "The way is still being found. Try again in a moment.",
  "Mapu se nepodařilo načíst. Zkontrolujte internet a zkuste to znovu.":
    "The map could not be loaded. Check the internet and try again.",
  "Tento prohlížeč neumí ukládat video. Otevřete editor v Chrome nebo Edge.":
    "This browser can't save video. Open the editor in Chrome or Edge.",
  "Ukládám video": "Saving video",
  Zrušit: "Cancel",
  "Chvilku…": "One moment…",
  "Počítač neumí v tomto rozlišení ukládat video. Zkuste Full HD.":
    "This computer can't save video at this resolution. Try Full HD.",
  "Mapa se nenačítá. Zkontrolujte internet a zkuste to znovu.":
    "The map isn't loading. Check the internet and try again.",
  "{p} %, zbývá asi {r}. Okno nechte otevřené.": "{p} %, about {r} left. Keep the window open.",
  "{p} %. Okno nechte otevřené.": "{p} %. Keep the window open.",
  "Dokončuji soubor…": "Finishing the file…",
  "Video se nepodařilo uložit. Zkuste Full HD nebo jiný prohlížeč (Chrome, Edge).":
    "The video could not be saved. Try Full HD or another browser (Chrome, Edge).",
  "Video je uložené: {n}": "Video saved: {n}",
  "Ukládám obrázek mapy": "Saving the map picture",
  "Obrázek se nepodařilo uložit.": "The picture could not be saved.",
  mapa: "map",
  Přiblížit: "Zoom in",
  Oddálit: "Zoom out",
};
// texts for the page; {name} parts are filled from o
export const t = (s: string, o?: Record<string, string | number>) => {
  let r = lang === "en" ? (EN[s] ?? s) : s;
  if (o) for (const k in o) r = r.replace(`{${k}}`, String(o[k]));
  return r;
};
export class UserError extends Error {} // its text is meant for the person using the editor
export function translatePage(root: HTMLElement) {
  if (lang === "cs") return;
  document.documentElement.lang = "en";
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) {
    const n = w.currentNode as Text,
      s = n.data.trim().replace(/\s+/g, " ");
    if (s && EN[s]) n.data = n.data.replace(n.data.trim(), EN[s]);
  }
  for (const e of root.querySelectorAll("[placeholder],[aria-label],[title]"))
    for (const a of ["placeholder", "aria-label", "title"]) {
      const v = e.getAttribute(a);
      if (v && EN[v]) e.setAttribute(a, EN[v]);
    }
  document.title = t(document.title);
}
export function setLang(l: string) {
  try {
    localStorage.setItem(LANG_KEY, l);
  } catch (_) {}
  location.reload();
}
