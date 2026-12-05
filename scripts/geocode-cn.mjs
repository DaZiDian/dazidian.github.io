// Offline-ish reverse geocoding for mainland China: Aliyun DataV publishes the
// administrative boundaries as GeoJSON, so a GPS point can be resolved to a
// province and a prefecture-level city without any paid map API key.
//
// The caller only ever receives 省 / 市 names. Coordinates are used transiently
// for point-in-polygon tests and are never written to collections.json — the
// privacy rule is "省市可以说，经纬度绝不暴露".
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const cacheDir = path.join(root, "data", "geo");
const BASE = "https://geo.datav.aliyun.com/areas_v3/bound";

const cachePath = (name) => path.join(cacheDir, `${name}.json`);

async function loadBoundary(name) {
  fs.mkdirSync(cacheDir, { recursive: true });
  const file = cachePath(name);
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8"));
  const res = await fetch(`${BASE}/${name}.json`);
  if (!res.ok) throw new Error(`boundary ${name}: HTTP ${res.status}`);
  const json = await res.json();
  fs.writeFileSync(file, JSON.stringify(json));
  return json;
}

function eachPolygon(feature, visit) {
  const geometry = feature.geometry;
  if (!geometry) return;
  const polygons =
    geometry.type === "Polygon" ? [geometry.coordinates]
    : geometry.type === "MultiPolygon" ? geometry.coordinates
    : [];
  for (const polygon of polygons) visit(polygon);
}

// Standard ray casting on the outer ring; holes are rare for city outlines and
// a false positive would still land inside the right province, so we keep it simple.
function inRing(ring, lng, lat) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const intersects = yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function findFeature(collection, lng, lat) {
  for (const feature of collection.features || []) {
    let hit = false;
    eachPolygon(feature, (polygon) => {
      if (!hit && polygon[0] && inRing(polygon[0], lng, lat)) hit = true;
    });
    if (hit) return feature;
  }
  return null;
}

const clean = (name) =>
  String(name || "")
    .replace(/(维吾尔|壮族|回族|自治区|特别行政区|省|市|地区|盟|自治州|县)$/g, "")
    .trim();

let provinceCache = null;

export async function locate(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < 3 || lat > 54 || lng < 73 || lng > 136) return null; // outside China
  provinceCache ||= await loadBoundary("100000_full");
  const province = findFeature(provinceCache, lng, lat);
  if (!province) return null;
  const adcode = province.properties?.adcode;
  const provinceName = clean(province.properties?.name);
  let cityName = "";
  if (adcode) {
    try {
      const cities = await loadBoundary(`${adcode}_full`);
      const city = findFeature(cities, lng, lat);
      cityName = clean(city?.properties?.name);
    } catch {
      cityName = "";
    }
  }
  const MUNICIPALITIES = new Set(["北京", "上海", "天津", "重庆"]);
  if (MUNICIPALITIES.has(provinceName)) cityName = provinceName;
  return { province: provinceName, city: cityName };
}

// `node scripts/geocode-cn.mjs 36.06 120.38` → { province: "山东", city: "青岛" }
if ((process.argv[1] || "").replace(/\\/g, "/").endsWith("scripts/geocode-cn.mjs")) {
  const [lat, lng] = process.argv.slice(2).map(Number);
  console.log(JSON.stringify(await locate(lat, lng)));
}
