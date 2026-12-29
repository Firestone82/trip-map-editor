import { locale, t } from "../i18n.ts";

export const uid = () => Math.random().toString(36).slice(2, 9);
export const esc = (s: string) =>
  s.replace(
    /[&<>"]/g,
    (c) => (({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }) as Record<string, string>)[c],
  );
export const kmText = (k: number) =>
  k < 10
    ? k.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
    : Math.round(k).toLocaleString(locale);
export const timeText = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
export const fileName = (s: string) =>
  (s || t("Trasa"))
    .normalize("NFC")
    .replace(/[^\p{L}\p{N} ._-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80) || t("Trasa");
