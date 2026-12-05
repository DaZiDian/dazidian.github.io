import { readFileSync, writeFileSync } from "node:fs";
const SRC = "E:/ZiDianBlog/mockups/v2";
const PUB = "E:/ZiDianBlog/v2.0.0/apps/web/public";
for (const name of ["admin.html", "dashboard.html"]) {
  let html = readFileSync(`${SRC}/${name}`, "utf8");
  html = html
    .replaceAll("../assets/", "/assets/")
    .replace(/(href|src)="assets\//g, '$1="/assets/')
    .replace(/(href|src)="console\.(css|js)\?v=2"/g, '$1="/console.$2?v=2"')
    .replaceAll('href="index.html#/', 'href="/#/')
    .replaceAll('href="index.html"', 'href="/"');
  writeFileSync(`${PUB}/${name}`, html);
  console.log(name, html.length);
}
for (const f of ["console.css", "console.js"]) {
  const css = readFileSync(`${SRC}/${f}`, "utf8");
  writeFileSync(`${PUB}/${f}`, css);
  console.log(f, css.length);
}
