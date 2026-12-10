import type { MeteostatCatalogEntry, StationInfo } from "../worker/stations";
import type { DailyObservation, StationDailySeries } from "./dataProcessing";

export const MAX_PARALLEL_WORKERS = 12;
export const FALLBACK_CANDIDATE_LIMIT = 3;
export const FALLBACK_MAX_KM = 50;
const MAX_RETRIES = 3;
const BASE_BACKOFF_MS = 1_000;

export interface FetchedStationMeta {
  stationName: string;
  address: string;
  region: string;
  lat: number;
  lon: number;
  wmoDisplay: string;
  sourceLabel: string;
  source: "wmo" | "fallback";
}

export interface FailedStationMeta {
  wmo_id: string;
  name: string;
  reason: "timeout" | "empty" | "exception" | "duplicate";
  detail: string;
}

export interface StationResultLog {
  wmoId: string;
  stationName: string;
  status: string;
  sourceLabel: string;
  detail: string;
}

export interface ParallelFetchOutcome {
  weatherSeries: StationDailySeries[];
  fetchedStations: FetchedStationMeta[];
  failedStations: FailedStationMeta[];
  stationResults: StationResultLog[];
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function findFallbackStations(
  stationId: string,
  lat: number,
  lon: number,
  catalog: readonly MeteostatCatalogEntry[],
  limit = FALLBACK_CANDIDATE_LIMIT,
): MeteostatCatalogEntry[] {
  const candidates: Array<{ entry: MeteostatCatalogEntry; dist: number }> = [];
  for (const entry of catalog) {
    if (entry.id === stationId || entry.wmo === stationId) continue;
    if (entry.dailyStart === null) continue;
    const dist = haversineKm(lat, lon, entry.lat, entry.lon);
    if (dist <= FALLBACK_MAX_KM) {
      candidates.push({ entry, dist });
    }
  }
  candidates.sort((a, b) => a.dist - b.dist);
  return candidates.slice(0, limit).map((c) => c.entry);
}

function parseNum(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number.parseFloat(trimmed);
  return Number.isFinite(num) ? num : null;
}

export function parseMeteostatDailyCsv(
  csvText: string,
  startDate: string,
  endDate: string,
): DailyObservation[] {
  const lines = csvText.split(/\r?\n/);
  if (lines.length < 2) return [];

  const header = lines[0].split(",").map((h) => h.trim());
  const idx = {
    year: header.indexOf("year"),
    month: header.indexOf("month"),
    day: header.indexOf("day"),
    temp: header.indexOf("temp"),
    tmin: header.indexOf("tmin"),
    tmax: header.indexOf("tmax"),
    rhum: header.indexOf("rhum"),
    prcp: header.indexOf("prcp"),
    wspd: header.indexOf("wspd"),
    pres: header.indexOf("pres"),
  };
  if (idx.year < 0 || idx.month < 0 || idx.day < 0) return [];

  const rows: DailyObservation[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line) continue;
    const cols = line.split(",");
    const year = cols[idx.year]?.trim();
    const month = cols[idx.month]?.trim();
    const day = cols[idx.day]?.trim();
    if (!year || !month || !day) continue;
    const iso = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
    if (iso < startDate || iso > endDate) continue;

    rows.push({
      date: iso,
      temp: idx.temp >= 0 ? parseNum(cols[idx.temp]) : null,
      tmin: idx.tmin >= 0 ? parseNum(cols[idx.tmin]) : null,
      tmax: idx.tmax >= 0 ? parseNum(cols[idx.tmax]) : null,
      rhum: idx.rhum >= 0 ? parseNum(cols[idx.rhum]) : null,
      prcp: idx.prcp >= 0 ? parseNum(cols[idx.prcp]) : null,
      wspd: idx.wspd >= 0 ? parseNum(cols[idx.wspd]) : null,
      pres: idx.pres >= 0 ? parseNum(cols[idx.pres]) : null,
    });
  }
  return rows;
}

async function gunzipResponse(response: Response): Promise<string> {
  const buf = new Uint8Array(await response.arrayBuffer());
  // Detect gzip magic bytes 1f 8b; if browser/proxy already decompressed, decode plain UTF-8.
  if (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
    const stream = new Response(buf).body!.pipeThrough(new DecompressionStream("gzip"));
    return new Response(stream).text();
  }
  return new TextDecoder("utf-8").decode(buf);
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function fetchYearCsv(
  meteostatId: string,
  year: number,
  startDate: string,
  endDate: string,
  fetcher: typeof fetch,
  signal?: AbortSignal,
): Promise<{ rows: DailyObservation[]; reason: "success" | "empty" | "exception"; error?: string }> {
  const url = `https://data.meteostat.net/daily/${year}/${encodeURIComponent(meteostatId)}.csv.gz`;
  let lastError = "";

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt += 1) {
    if (signal?.aborted) throw signal.reason ?? new DOMException("Aborted", "AbortError");
    try {
      const response = await fetcher(url, { signal });
      if (response.status === 404) {
        return { rows: [], reason: "empty" };
      }
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const csvText = await gunzipResponse(response);
      return { rows: parseMeteostatDailyCsv(csvText, startDate, endDate), reason: "success" };
    } catch (err) {
      if (signal?.aborted) throw err;
      lastError = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      if (attempt < MAX_RETRIES) {
        await sleep(BASE_BACKOFF_MS * 2 ** (attempt - 1), signal);
      }
    }
  }

  return { rows: [], reason: "exception", error: lastError };
}

export async function fetchStationDailyRows(
  meteostatId: string,
  startDate: string,
  endDate: string,
  inventory: { dailyStart?: number | null; dailyEnd?: number | null } | undefined,
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<{ rows: DailyObservation[]; reason: "success" | "empty" | "exception"; logs: string[] }> {
  if (inventory && inventory.dailyStart === null) {
    return { rows: [], reason: "empty", logs: [`${meteostatId}: no daily inventory`] };
  }

  const reqStartYear = Number.parseInt(startDate.slice(0, 4), 10);
  const reqEndYear = Number.parseInt(endDate.slice(0, 4), 10);
  const effectiveStart =
    inventory?.dailyStart != null ? Math.max(reqStartYear, inventory.dailyStart) : reqStartYear;
  const effectiveEnd =
    inventory?.dailyEnd != null ? Math.min(reqEndYear, inventory.dailyEnd) : reqEndYear;

  if (effectiveStart > effectiveEnd) {
    return { rows: [], reason: "empty", logs: [`${meteostatId}: outside inventory range`] };
  }

  const allRows: DailyObservation[] = [];
  const logs: string[] = [];
  let hadException = false;

  for (let year = effectiveStart; year <= effectiveEnd; year += 1) {
    const res = await fetchYearCsv(meteostatId, year, startDate, endDate, fetcher, signal);
    if (res.rows.length > 0) {
      allRows.push(...res.rows);
    } else if (res.reason === "exception") {
      hadException = true;
      logs.push(`${meteostatId}/${year}: ${res.error}`);
    }
  }

  if (allRows.length > 0) {
    return { rows: allRows, reason: "success", logs };
  }
  return {
    rows: [],
    reason: hadException ? "exception" : "empty",
    logs: logs.length > 0 ? logs : [`${meteostatId}: empty`],
  };
}

export type SingleStationOutcome =
  | {
      ok: true;
      series: StationDailySeries;
      sourceId: string;
      fetchedStation: FetchedStationMeta;
      stationResult: StationResultLog;
    }
  | {
      ok: false;
      failedStation: FailedStationMeta;
      stationResult: StationResultLog;
    };

export async function fetchStationWithFallback(
  wmoId: string,
  info: StationInfo,
  fallbackCatalog: readonly MeteostatCatalogEntry[],
  startDate: string,
  endDate: string,
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<SingleStationOutcome> {
  const logs: string[] = [];
  const primaryId = info.meteostatId ?? wmoId;

  let chosenRows: DailyObservation[] = [];
  let lastReason: "success" | "empty" | "exception" = "empty";
  let source = { id: primaryId, name: info.name, lat: info.lat, lon: info.lon };
  let stationSource: "wmo" | "fallback" = "wmo";

  const primaryInv =
    info.in_meteostat === false
      ? { dailyStart: null, dailyEnd: null }
      : info.dailyStart !== undefined
        ? { dailyStart: info.dailyStart, dailyEnd: info.dailyEnd }
        : undefined;

  const primaryRes = await fetchStationDailyRows(
    primaryId,
    startDate,
    endDate,
    primaryInv,
    fetcher,
    signal,
  );
  logs.push(...primaryRes.logs);
  lastReason = primaryRes.reason;
  chosenRows = primaryRes.rows;

  if (chosenRows.length === 0) {
    const fallbacks = findFallbackStations(primaryId, info.lat, info.lon, fallbackCatalog);
    if (fallbacks.length === 0) {
      logs.push("Fallback lookup: no other station within 50 km");
    } else {
      for (const candidate of fallbacks) {
        const fbRes = await fetchStationDailyRows(
          candidate.id,
          startDate,
          endDate,
          { dailyStart: candidate.dailyStart, dailyEnd: candidate.dailyEnd },
          fetcher,
          signal,
        );
        logs.push(...fbRes.logs);
        lastReason = fbRes.reason;
        if (fbRes.rows.length > 0) {
          chosenRows = fbRes.rows;
          source = { id: candidate.id, name: candidate.name, lat: candidate.lat, lon: candidate.lon };
          stationSource = "fallback";
          break;
        }
      }
    }
  }

  if (chosenRows.length > 0) {
    const isPrimary = stationSource === "wmo";
    const sourceLabel = isPrimary ? "สถานีหลัก" : "สถานีใกล้เคียง (Fallback)";
    const detail = isPrimary
      ? "ดึงข้อมูลจากสถานีหลักสำเร็จ"
      : `สถานีหลักไม่มีข้อมูล จึงใช้ข้อมูลจาก ${source.name} (${source.id}) แทน`;

    return {
      ok: true,
      series: { wmoId, rows: chosenRows },
      sourceId: source.id,
      fetchedStation: {
        stationName: info.name,
        address: info.address,
        region: info.region,
        lat: source.lat,
        lon: source.lon,
        wmoDisplay: isPrimary ? wmoId : `${wmoId} → ${source.id}`,
        sourceLabel,
        source: stationSource,
      },
      stationResult: {
        wmoId,
        stationName: info.name,
        status: "สำเร็จ",
        sourceLabel,
        detail,
      },
    };
  }

  const detail = logs.slice(-3).join("; ") || "no detail";
  let finalReason: "timeout" | "empty" | "exception";
  let thaiDetail: string;
  if (detail.toLowerCase().includes("timeout")) {
    finalReason = "timeout";
    thaiDetail = "เชื่อมต่อเกินเวลาที่กำหนด (Timeout)";
  } else if (lastReason === "empty") {
    finalReason = "empty";
    thaiDetail = "ช่วงเวลาดังกล่าวไม่มีข้อมูลในฐานข้อมูล";
  } else {
    finalReason = "exception";
    thaiDetail = "เกิดความผิดพลาดในการเชื่อมต่อ API";
  }

  return {
    ok: false,
    failedStation: { wmo_id: wmoId, name: info.name, reason: finalReason, detail },
    stationResult: {
      wmoId,
      stationName: info.name,
      status: "ล้มเหลว",
      sourceLabel: "-",
      detail: thaiDetail,
    },
  };
}

export async function fetchStationsParallel(params: {
  stations: Record<string, StationInfo>;
  fallbackCatalog: readonly MeteostatCatalogEntry[];
  startDate: string;
  endDate: string;
  onProgress?: (completed: number, total: number, stationName: string) => void;
  fetcher?: typeof fetch;
  fetchOne?: (
    wmoId: string,
    info: StationInfo,
  ) => Promise<SingleStationOutcome>;
  signal?: AbortSignal;
}): Promise<ParallelFetchOutcome> {
  const entries = Object.entries(params.stations);
  const total = entries.length;
  if (total === 0) {
    return { weatherSeries: [], fetchedStations: [], failedStations: [], stationResults: [] };
  }

  const rawResults: SingleStationOutcome[] = [];
  let nextIdx = 0;
  let completed = 0;

  const runWorker = async () => {
    for (;;) {
      if (params.signal?.aborted) {
        throw params.signal.reason ?? new DOMException("Aborted", "AbortError");
      }
      const idx = nextIdx++;
      if (idx >= total) return;
      const [wmoId, info] = entries[idx];

      let outcome: SingleStationOutcome;
      try {
        outcome = params.fetchOne
          ? await params.fetchOne(wmoId, info)
          : await fetchStationWithFallback(
              wmoId,
              info,
              params.fallbackCatalog,
              params.startDate,
              params.endDate,
              params.fetcher ?? fetch,
              params.signal,
            );
      } catch (err) {
        if (params.signal?.aborted) throw err;
        const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
        outcome = {
          ok: false,
          failedStation: {
            wmo_id: wmoId,
            name: info.name,
            reason: "exception",
            detail: `Unhandled error: ${msg}`,
          },
          stationResult: {
            wmoId,
            stationName: info.name,
            status: "ล้มเหลว",
            sourceLabel: "-",
            detail: "เกิดความผิดพลาดในการเชื่อมต่อ API",
          },
        };
      }

      rawResults.push(outcome);
      completed += 1;
      params.onProgress?.(completed, total, info.name);
    }
  };

  const workers = Math.min(MAX_PARALLEL_WORKERS, total);
  await Promise.all(Array.from({ length: workers }, () => runWorker()));

  // Primary stations first, so a station's own data wins over another station's fallback copy of it.
  rawResults.sort((a, b) => {
    const aPrimary = a.ok && a.fetchedStation.source === "wmo" ? 0 : 1;
    const bPrimary = b.ok && b.fetchedStation.source === "wmo" ? 0 : 1;
    return aPrimary - bPrimary;
  });

  const usedSources = new Set<string>();
  const weatherSeries: StationDailySeries[] = [];
  const fetchedStations: FetchedStationMeta[] = [];
  const failedStations: FailedStationMeta[] = [];
  const stationResults: StationResultLog[] = [];

  for (const res of rawResults) {
    if (res.ok && usedSources.has(res.sourceId)) {
      failedStations.push({
        wmo_id: res.stationResult.wmoId,
        name: res.stationResult.stationName,
        reason: "duplicate",
        detail: `fallback ${res.sourceId} already counted`,
      });
      stationResults.push({
        ...res.stationResult,
        status: "ไม่นับซ้ำ",
        detail: `สถานีสำรอง ${res.sourceId} ถูกนับแล้ว จึงไม่นำมาเฉลี่ยซ้ำ`,
      });
      continue;
    }

    if (res.ok) {
      usedSources.add(res.sourceId);
      weatherSeries.push(res.series);
      fetchedStations.push(res.fetchedStation);
    } else {
      failedStations.push(res.failedStation);
    }
    stationResults.push(res.stationResult);
  }

  return { weatherSeries, fetchedStations, failedStations, stationResults };
}
