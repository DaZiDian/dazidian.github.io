// Import a folder of photos into a collection category.
//
//   node scripts/import-photos.mjs <folder> --category=photo [--password=...] [--dry]
//
// EXIF is read by scripts/exif-dump.py (Pillow), the GPS point is resolved to
// 省/市 with scripts/geocode-cn.mjs, and only those names are sent to the API —
// coordinates never leave this process.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { locate } from "./geocode-cn.mjs";

const root = path.resolve(import.meta.dirname, "..");
const api = process.env.API_BASE || "http://127.0.0.1:8788";

const args = process.argv.slice(2);
const folder = args.find((a) => !a.startsWith("--"));
const opt = (name, fallback = "") => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split("=").slice(1).join("=") : fallback;
};
const dry = args.includes("--dry");
const category = opt("category", "photo");
const password = opt("password", process.env.AUTH_OWNER_PASSWORD || "");
const email = opt("email", (process.env.AUTH_OWNER_EMAILS || "").split(",")[0].trim());
const prefix = opt("prefix", "");

if (!email || !password) {
  console.error("需要站长账号：--email=... --password=... 或设置 AUTH_OWNER_EMAILS / AUTH_OWNER_PASSWORD");
  process.exit(2);
}

if (!folder) {
  console.error("usage: node scripts/import-photos.mjs <folder> --category=photo [--dry]");
  process.exit(1);
}
if (!fs.existsSync(folder)) {
  console.error(`folder not found: ${folder}`);
  process.exit(1);
}

const outDir = path.join(root, "apps", "web", "public", "assets", "collections", category);
fs.mkdirSync(outDir, { recursive: true });

const dump = execFileSync(
  "python",
  [path.join(root, "scripts", "exif-dump.py"), folder, outDir, "--max", "2400", "--quality", "82"],
  { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
);
const rows = JSON.parse(dump);

async function login() {
  const res = await fetch(`${api}/api/go/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw new Error(`login failed: HTTP ${res.status}`);
  const auth = await res.json();
  if (auth.role !== "owner") throw new Error("this account is not an owner");
  return auth.token;
}

const dateLabel = (taken) => {
  const m = /^(\d{4})[:\-](\d{2})[:\-](\d{2})/.exec(taken || "");
  return m ? `${m[1]}.${m[2]}` : "";
};

const token = dry ? "" : await login();
let added = 0;
let skipped = 0;

for (const row of rows) {
  if (row.error) {
    console.warn(`skip ${path.basename(row.file)}: ${row.error}`);
    skipped++;
    continue;
  }
  const meta = {
    camera: row.camera,
    lens: row.lens,
    aperture: row.aperture,
    shutter: row.shutter,
    iso: row.iso,
    focal: row.focal,
    takenAt: (row.taken || "").replace(/^(\d{4}):(\d{2}):(\d{2})/, "$1-$2-$3"),
  };
  if (row.lat != null && row.lng != null) {
    const place = await locate(row.lat, row.lng);
    if (place) meta.location = [place.province, place.city].filter(Boolean).join(" · ");
  }
  const rel = path.relative(path.join(root, "apps", "web", "public"), row.out).split(path.sep).join("/");
  const title = prefix ? `${prefix}${path.basename(row.file, path.extname(row.file))}` : path.basename(row.file, path.extname(row.file));
  const photo = {
    src: `/${rel}`,
    title,
    date: dateLabel(row.taken),
    note: "",
    meta,
  };
  if (dry) {
    console.log(JSON.stringify(photo, null, 2));
    added++;
    continue;
  }
  const res = await fetch(`${api}/api/go/collections/photos`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ categoryId: category, photo }),
  });
  if (!res.ok) {
    console.warn(`skip ${photo.title}: HTTP ${res.status} ${await res.text()}`);
    skipped++;
    continue;
  }
  added++;
  console.log(`added ${photo.src}${meta.location ? ` (${meta.location})` : ""}`);
}

console.log(`\nimported ${added}, skipped ${skipped}, category=${category}, output=${path.relative(root, outDir)}`);
