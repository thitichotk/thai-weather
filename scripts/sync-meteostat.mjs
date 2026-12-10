import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const localStationsPath = path.join(rootDir, "stations.json");
const outputPath = path.join(rootDir, "meteostat_stations.json");

const REGIONAL_COUNTRIES = new Set(["TH", "MM", "LA", "KH", "MY"]);

function haversineKm(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function parseYear(isoDate) {
  if (typeof isoDate !== "string" || isoDate.length < 4) return null;
  const yr = Number.parseInt(isoDate.slice(0, 4), 10);
  return Number.isFinite(yr) ? yr : null;
}

const localStations = JSON.parse(readFileSync(localStationsPath, "utf-8"));
const localEntries = Object.entries(localStations);

function nearestLocalRegion(lat, lon) {
  let bestRegion = "ภาคกลาง";
  let bestDist = Infinity;
  for (const [, info] of localEntries) {
    const dist = haversineKm(lat, lon, info.lat, info.lon);
    if (dist < bestDist) {
      bestDist = dist;
      bestRegion = info.region;
    }
  }
  return bestRegion;
}

// Use curl so macOS system CA roots are used consistently (Node on macOS can lack corp/local roots).
const gzBuffer = execFileSync("curl", [
  "-fsSL",
  "https://bulk.meteostat.net/v2/stations/lite.json.gz",
]);
const raw = JSON.parse(gunzipSync(gzBuffer).toString("utf-8"));

const filtered = raw
  .filter(
    (s) =>
      REGIONAL_COUNTRIES.has(s.country) &&
      typeof s.id === "string" &&
      s.location &&
      typeof s.location.latitude === "number" &&
      typeof s.location.longitude === "number",
  )
  .map((s) => {
    const wmo = typeof s.identifiers?.wmo === "string" ? s.identifiers.wmo.trim() : null;
    const lat = Number(s.location.latitude);
    const lon = Number(s.location.longitude);
    const localMatch = wmo ? localStations[wmo] : null;
    const region =
      s.country === "TH" ? (localMatch?.region ?? nearestLocalRegion(lat, lon)) : null;

    return {
      id: s.id.trim(),
      wmo: wmo && /^\d+$/.test(wmo) ? wmo : null,
      name: (s.name?.en ?? `Station ${s.id}`).trim(),
      country: s.country,
      region,
      lat,
      lon,
      dailyStart: parseYear(s.inventory?.daily?.start),
      dailyEnd: parseYear(s.inventory?.daily?.end),
    };
  })
  .sort((a, b) => a.id.localeCompare(b.id));

writeFileSync(outputPath, `${JSON.stringify(filtered, null, 2)}\n`, "utf-8");
const thCount = filtered.filter((s) => s.country === "TH").length;
console.log(`Wrote ${filtered.length} regional stations (${thCount} in TH) to meteostat_stations.json`);
