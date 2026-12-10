export interface StationInfo {
  name: string;
  address: string;
  lat: number;
  lon: number;
  region: string;
  meteostatId?: string;
  in_meteostat?: boolean;
  dailyStart?: number | null;
  dailyEnd?: number | null;
}

export interface MeteostatCatalogEntry {
  id: string;
  wmo: string | null;
  name: string;
  country: string;
  region: string | null;
  lat: number;
  lon: number;
  dailyStart: number | null;
  dailyEnd: number | null;
}

export interface StationsApiPayload {
  stations: Record<string, StationInfo>;
  sources: string[];
  fallbackCatalog: MeteostatCatalogEntry[];
}

export const TMD_STATION_API_URL = "https://data.tmd.go.th/api/Station/v1/";
export const STATION_API_TIMEOUT_MS = 10_000;
export const USER_AGENT = "Thai-Weather/2.0 (+https://thaiweather.thitichotk.com)";

export const REGION_COLORS: Record<string, string> = {
  ภาคเหนือ: "#1f7fd6",
  ภาคตะวันออกเฉียงเหนือ: "#a97c1f",
  ภาคตะวันตก: "#2a7d4f",
  ภาคกลาง: "#c0342a",
  ภาคตะวันออก: "#4a3aa7",
  ภาคใต้: "#1a9e8f",
};

export const PROVINCE_TO_REGION: Record<string, string> = {
  // ภาคเหนือ (9)
  เชียงใหม่: "ภาคเหนือ",
  เชียงราย: "ภาคเหนือ",
  ลำปาง: "ภาคเหนือ",
  ลำพูน: "ภาคเหนือ",
  แม่ฮ่องสอน: "ภาคเหนือ",
  น่าน: "ภาคเหนือ",
  พะเยา: "ภาคเหนือ",
  แพร่: "ภาคเหนือ",
  อุตรดิตถ์: "ภาคเหนือ",
  // ภาคตะวันออกเฉียงเหนือ (20)
  กาฬสินธุ์: "ภาคตะวันออกเฉียงเหนือ",
  ขอนแก่น: "ภาคตะวันออกเฉียงเหนือ",
  ชัยภูมิ: "ภาคตะวันออกเฉียงเหนือ",
  นครพนม: "ภาคตะวันออกเฉียงเหนือ",
  นครราชสีมา: "ภาคตะวันออกเฉียงเหนือ",
  บึงกาฬ: "ภาคตะวันออกเฉียงเหนือ",
  บุรีรัมย์: "ภาคตะวันออกเฉียงเหนือ",
  มหาสารคาม: "ภาคตะวันออกเฉียงเหนือ",
  มุกดาหาร: "ภาคตะวันออกเฉียงเหนือ",
  ยโสธร: "ภาคตะวันออกเฉียงเหนือ",
  ร้อยเอ็ด: "ภาคตะวันออกเฉียงเหนือ",
  เลย: "ภาคตะวันออกเฉียงเหนือ",
  ศรีสะเกษ: "ภาคตะวันออกเฉียงเหนือ",
  สกลนคร: "ภาคตะวันออกเฉียงเหนือ",
  สุรินทร์: "ภาคตะวันออกเฉียงเหนือ",
  หนองคาย: "ภาคตะวันออกเฉียงเหนือ",
  หนองบัวลำภู: "ภาคตะวันออกเฉียงเหนือ",
  อำนาจเจริญ: "ภาคตะวันออกเฉียงเหนือ",
  อุดรธานี: "ภาคตะวันออกเฉียงเหนือ",
  อุบลราชธานี: "ภาคตะวันออกเฉียงเหนือ",
  // ภาคตะวันตก (5)
  ตาก: "ภาคตะวันตก",
  กาญจนบุรี: "ภาคตะวันตก",
  ราชบุรี: "ภาคตะวันตก",
  เพชรบุรี: "ภาคตะวันตก",
  ประจวบคีรีขันธ์: "ภาคตะวันตก",
  // ภาคตะวันออก (7)
  ชลบุรี: "ภาคตะวันออก",
  ระยอง: "ภาคตะวันออก",
  จันทบุรี: "ภาคตะวันออก",
  ตราด: "ภาคตะวันออก",
  ฉะเชิงเทรา: "ภาคตะวันออก",
  ปราจีนบุรี: "ภาคตะวันออก",
  สระแก้ว: "ภาคตะวันออก",
  // ภาคกลาง (22)
  กรุงเทพมหานคร: "ภาคกลาง",
  สมุทรปราการ: "ภาคกลาง",
  นนทบุรี: "ภาคกลาง",
  ปทุมธานี: "ภาคกลาง",
  พระนครศรีอยุธยา: "ภาคกลาง",
  อ่างทอง: "ภาคกลาง",
  ลพบุรี: "ภาคกลาง",
  สิงห์บุรี: "ภาคกลาง",
  ชัยนาท: "ภาคกลาง",
  สระบุรี: "ภาคกลาง",
  นครนายก: "ภาคกลาง",
  นครสวรรค์: "ภาคกลาง",
  อุทัยธานี: "ภาคกลาง",
  กำแพงเพชร: "ภาคกลาง",
  สุโขทัย: "ภาคกลาง",
  พิษณุโลก: "ภาคกลาง",
  พิจิตร: "ภาคกลาง",
  เพชรบูรณ์: "ภาคกลาง",
  สุพรรณบุรี: "ภาคกลาง",
  นครปฐม: "ภาคกลาง",
  สมุทรสาคร: "ภาคกลาง",
  สมุทรสงคราม: "ภาคกลาง",
  // ภาคใต้ (14)
  ชุมพร: "ภาคใต้",
  สุราษฎร์ธานี: "ภาคใต้",
  นครศรีธรรมราช: "ภาคใต้",
  พัทลุง: "ภาคใต้",
  สงขลา: "ภาคใต้",
  ปัตตานี: "ภาคใต้",
  ยะลา: "ภาคใต้",
  นราธิวาส: "ภาคใต้",
  ระนอง: "ภาคใต้",
  พังงา: "ภาคใต้",
  ภูเก็ต: "ภาคใต้",
  กระบี่: "ภาคใต้",
  ตรัง: "ภาคใต้",
  สตูล: "ภาคใต้",
};

export function isoProvinceToRegion(code: string | number | null | undefined): string | null {
  if (code == null) return null;
  const raw = String(code).trim().replace(/^TH-/, "");
  if (!/^\d+$/.test(raw)) return null;
  const num = Number.parseInt(raw, 10);
  if (num >= 50 && num <= 58) return "ภาคเหนือ";
  if (num >= 30 && num <= 49) return "ภาคตะวันออกเฉียงเหนือ";
  if ([63, 70, 71, 76, 77].includes(num)) return "ภาคตะวันตก";
  if ([20, 21, 22, 23, 24, 25, 27].includes(num)) return "ภาคตะวันออก";
  if (num >= 80 && num <= 96) return "ภาคใต้";
  if ((num >= 10 && num <= 19) || [26, 60, 61, 62, 64, 65, 66, 67, 72, 73, 74, 75].includes(num)) {
    return "ภาคกลาง";
  }
  return null;
}

export function normalizeLocalStations(raw: Record<string, unknown>): Record<string, StationInfo> {
  const cleaned: Record<string, StationInfo> = {};
  for (const [stationId, payload] of Object.entries(raw)) {
    if (!payload || typeof payload !== "object") continue;
    const rec = payload as Record<string, unknown>;
    const lat = Number(rec.lat);
    const lon = Number(rec.lon);
    if (
      typeof rec.name !== "string" ||
      typeof rec.address !== "string" ||
      typeof rec.region !== "string" ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lon)
    ) {
      continue;
    }
    cleaned[stationId.trim()] = {
      name: rec.name.trim(),
      address: rec.address.trim(),
      lat,
      lon,
      region: rec.region.trim(),
    };
  }
  return cleaned;
}

export function parseTmdStations(payload: unknown): Record<string, StationInfo> {
  if (!payload || typeof payload !== "object") return {};
  const list = (payload as { Station?: unknown }).Station;
  if (!Array.isArray(list)) return {};

  const stations: Record<string, StationInfo> = {};
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (
      typeof rec.WmoCode !== "string" ||
      typeof rec.StationNameThai !== "string" ||
      typeof rec.Province !== "string"
    ) {
      continue;
    }
    const wmoId = rec.WmoCode.trim();
    const name = rec.StationNameThai.trim();
    const province = rec.Province.trim();
    const region = PROVINCE_TO_REGION[province];
    const lat = Number(rec.Latitude);
    const lon = Number(rec.Longitude);
    if (!/^\d+$/.test(wmoId) || !name || !region || !Number.isFinite(lat) || !Number.isFinite(lon)) {
      continue;
    }
    const displayName =
      name.startsWith("สถานี") || name.startsWith("ศูนย์") ? name : `สถานีอุตุนิยมวิทยา${name}`;
    const address = province === "กรุงเทพมหานคร" ? province : `จ.${province}`;
    stations[wmoId] = { name: displayName, address, lat, lon, region };
  }
  return stations;
}

export function mergeStationCatalogs(
  localStations: Record<string, StationInfo>,
  tmdStations: Record<string, StationInfo> = {},
  meteostatCatalog: readonly MeteostatCatalogEntry[] = [],
): Record<string, StationInfo> {
  const merged: Record<string, StationInfo> = {};
  for (const [sid, info] of Object.entries(localStations)) {
    merged[sid] = { ...info };
  }

  for (const [wmoId, info] of Object.entries(tmdStations)) {
    if (!merged[wmoId]) {
      merged[wmoId] = { ...info };
    }
  }

  const msByWmo = new Map<string, MeteostatCatalogEntry>();
  for (const entry of meteostatCatalog) {
    if (entry.country !== "TH" || !entry.wmo) continue;
    msByWmo.set(entry.wmo, entry);
    if (!merged[entry.wmo]) {
      merged[entry.wmo] = {
        name: entry.name,
        address: "ประเทศไทย",
        lat: entry.lat,
        lon: entry.lon,
        region: entry.region || "ภาคกลาง",
      };
    }
  }

  if (msByWmo.size > 0) {
    for (const [wmoId, info] of Object.entries(merged)) {
      const msEntry = msByWmo.get(wmoId);
      info.in_meteostat = Boolean(msEntry);
      if (msEntry) {
        info.meteostatId = msEntry.id;
        info.dailyStart = msEntry.dailyStart;
        info.dailyEnd = msEntry.dailyEnd;
      }
    }
  }

  return merged;
}

export async function fetchTmdStations(
  options: { uid?: string; ukey?: string; fetcher?: typeof fetch } = {},
): Promise<Record<string, StationInfo>> {
  // shortcut: defaults to TMD's public demo credentials; set TMD_API_UID/TMD_API_UKEY secrets if rate-limited.
  const uid = options.uid || "demo";
  const ukey = options.ukey || "demokey";
  const fetcher = options.fetcher ?? fetch;
  const url = `${TMD_STATION_API_URL}?uid=${encodeURIComponent(uid)}&ukey=${encodeURIComponent(ukey)}&format=json`;
  const response = await fetcher(url, {
    headers: { "User-Agent": USER_AGENT },
    signal: AbortSignal.timeout(STATION_API_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`TMD API HTTP ${response.status}`);
  }
  return parseTmdStations(await response.json());
}
