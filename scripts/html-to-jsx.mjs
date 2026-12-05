// One-off converter: mockups/v2/index.html body -> React JSX component.
// Keeps every tag, attribute and text run so the rendered DOM is identical to
// the hand-written mockup. Text nodes are emitted as {"..."} string expressions
// so JSX does not re-flow the original whitespace.
//
//   node scripts/html-to-jsx.mjs mockups/v2/index.html src/mock/Markup.tsx MockMarkup
//
import { readFileSync, writeFileSync } from "node:fs";

const [, , input, output, component = "MockMarkup"] = process.argv;
const html = readFileSync(input, "utf8");

const bodyStart = html.indexOf("<body");
const bodyEnd = html.lastIndexOf("</body>");
const body = html.slice(html.indexOf(">", bodyStart) + 1, bodyEnd);

const voidTags = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta",
  "param", "source", "track", "wbr", "path", "circle", "rect", "line", "polyline",
  "polygon", "use", "stop", "ellipse", "image", "animate", "feoffset", "fegaussianblur",
]);

const attrRename = {
  class: "className",
  for: "htmlFor",
  tabindex: "tabIndex",
  maxlength: "maxLength",
  minlength: "minLength",
  readonly: "readOnly",
  colspan: "colSpan",
  rowspan: "rowSpan",
  autocomplete: "autoComplete",
  autofocus: "autoFocus",
  contenteditable: "contentEditable",
  crossorigin: "crossOrigin",
  referrerpolicy: "referrerPolicy",
  allowfullscreen: "allowFullScreen",
  frameborder: "frameBorder",
  enctype: "encType",
  novalidate: "noValidate",
  srcset: "srcSet",
  datetime: "dateTime",
  accesskey: "accessKey",
  spellcheck: "spellCheck",
  playsinline: "playsInline",
  autoplay: "autoPlay",
  allowtransparency: "allowTransparency",
  "xlink:href": "href",
};

function camelCaseSvg(name) {
  if (name.startsWith("aria-") || name.startsWith("data-")) return name;
  if (attrRename[name]) return attrRename[name];
  if (!name.includes("-")) return name;
  return name.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
}

function styleToObject(value) {
  const pairs = value
    .split(";")
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const i = p.indexOf(":");
      return [p.slice(0, i).trim(), p.slice(i + 1).trim()];
    });
  const body = pairs
    .map(([k, v]) => {
      const key = k.startsWith("--") ? JSON.stringify(k) : k.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      return `${key}: ${JSON.stringify(v)}`;
    })
    .join(", ");
  return `{{ ${body} }}`;
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: "\u00a0" };
const decode = (s) => s.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, e) => ENTITIES[e]);

const tokens = body.match(/<!--[\s\S]*?-->|<\/?[a-zA-Z][^>]*>|[^<]+/g) || [];
let out = "";
let depth = 0;
const stack = [];

for (const token of tokens) {
  if (token.startsWith("<!--")) continue;
  if (token.startsWith("</")) {
    const name = token.slice(2, -1).trim().toLowerCase();
    out += `</${name}>\n`;
    stack.pop();
    depth--;
    continue;
  }
  if (token.startsWith("<")) {
    const inner = token.slice(1, -1).trim();
    const closingSlash = inner.endsWith("/");
    const raw = closingSlash ? inner.slice(0, -1).trim() : inner;
    const nameMatch = raw.match(/^([a-zA-Z][\w:-]*)/);
    if (!nameMatch) continue;
    const name = nameMatch[1];
    const rest = raw.slice(name.length);
    const attrs = [];
    const attrRe = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g;
    let m;
    while ((m = attrRe.exec(rest))) {
      const key = m[1];
      if (!key || key === "/") continue;
      const value = m[2] !== undefined ? m[2] : m[3];
      const jsxKey = key === "style" && value ? "style" : camelCaseSvg(key);
      if (value === undefined) {
        attrs.push(jsxKey);
      } else if (key === "style") {
        attrs.push(`${jsxKey}=${styleToObject(value)}`);
      } else {
        attrs.push(`${jsxKey}=${JSON.stringify(decode(value))}`);
      }
    }
    const attrText = attrs.length ? " " + attrs.join(" ") : "";
    const isVoid = voidTags.has(name.toLowerCase());
    out += `<${name}${attrText}${isVoid ? " /" : ""}>\n`;
    if (!isVoid) {
      stack.push(name);
      depth++;
    }
    continue;
  }
  const text = token;
  if (!text.trim()) {
    // pure whitespace between tags: keep as a single space string to mirror HTML flow
    out += `{" "}\n`;
    continue;
  }
  out += `{${JSON.stringify(decode(text))}}\n`;
}

if (stack.length) {
  console.error("unbalanced tags:", stack.join(" > "));
}

const file = `// AUTO-GENERATED from mockups/v2/index.html — edit the mockup, then re-run
// scripts/html-to-jsx.mjs. The markup is a verbatim transcription so the page
// renders exactly like the design prototype.
/* eslint-disable */
// @ts-nocheck
export function ${component}() {
  return (
    <>
${out}
    </>
  );
}
`;

writeFileSync(output, file);
console.log(`wrote ${output} (${file.length} bytes, ${tokens.length} tokens)`);
