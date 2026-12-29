import type { LayerSpecification, StyleSpecification, SymbolLayerSpecification } from "maplibre-gl";
import { getJson } from "../core/async.ts";
import { lang } from "../i18n.ts";

/* ---------- drawn map: free vector map OpenFreeMap, names in Czech where they exist ---------- */
export const Drawn = {
  p: null as Promise<StyleSpecification> | null,
  get(): Promise<StyleSpecification> {
    return (
      this.p ||
      (this.p = getJson<StyleSpecification>("https://tiles.openfreemap.org/styles/liberty", 12000).catch((e) => {
        this.p = null;
        throw e;
      }))
    );
  },
  layers(j: StyleSpecification, names: boolean): LayerSpecification[] {
    return j.layers
      .filter((l) => l.type !== "fill-extrusion" && (names || l.type !== "symbol"))
      .map((l) => {
        const layout: SymbolLayerSpecification["layout"] = { ...l.layout },
          t = layout["text-field"];
        if (t && JSON.stringify(t).includes("name:latin"))
          layout["text-field"] = ["coalesce", ["get", "name:" + lang], ["get", "name:latin"], ["get", "name"]];
        return { ...l, id: "m-" + l.id, layout } as LayerSpecification;
      });
  },
};
