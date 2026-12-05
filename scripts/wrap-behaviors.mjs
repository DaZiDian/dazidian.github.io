import { readFileSync, writeFileSync } from "node:fs";

const file = process.argv[2];
let s = readFileSync(file, "utf8");
s = s.replace(/^\(\(\) => \{/, "function run() {");
s = s.replace(/\}\)\(\);\s*$/, "}\n");

const head = `// Ported from mockups/v2/app.js. The prototype drives the DOM directly, so the
// React tree only renders markup; this module owns routing, theme, language,
// player, modals, boot sequence and the transition effects.
/* eslint-disable */
// @ts-nocheck
import { DATA as MOCK_DATA } from "./data";

(window as any).V2_DATA = MOCK_DATA;

let started = false;

export function startMock() {
  if (started) return;
  started = true;
  run();
}

`;

writeFileSync(file, head + s);
console.log("wrapped", file, s.length);
