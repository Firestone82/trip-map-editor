// npm run dev: serves dist/index.html on http://localhost:5173 and builds it again after every change in src/
import fs from "node:fs";
import http from "node:http";
import { buildPage } from "./build.ts";

const page = new URL("../dist/index.html", import.meta.url);
let timer: ReturnType<typeof setTimeout> | undefined;
const rebuild = () =>
  buildPage().then(
    () => console.log(new Date().toLocaleTimeString(), "built"),
    (e: Error) => console.error(e.message),
  );
await rebuild();
fs.watch(new URL("../src/", import.meta.url), { recursive: true }, () => {
  clearTimeout(timer);
  timer = setTimeout(rebuild, 80);
});
http
  .createServer((_, res) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(fs.readFileSync(page));
  })
  .listen(5173, "127.0.0.1", () => console.log("http://localhost:5173"));
