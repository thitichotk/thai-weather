import type { OniRow } from "../worker/oni";
import type { StationInfo } from "../worker/stations";

export const INTERPOLATE_LIMIT_DAYS = 14;

export interface DailyObservation {
  date: string; // YYYY-MM-DD
  temp: number | null;
  tmin: number | null;
  tmax: number | null;
  rhum: number | null;
  prcp: number | null;
  wspd: number | null;
  pres: number | null;
}

export interface StationDailySeries {
  wmoId: string;
  rows: DailyObservation[];
}

export interface MonthlyWeatherRow {
  year_month: string;
  temp_mean: number | null;
  tmax_max: number | null;
  tmin_min: number | null;
  rhum_mean: number | null;
  wspd_mean: number | null;
  pres_mean: number | null;
  prcp_sum: number | null;
  rainy_days: number | null;
  ONI_Index?: number | null;
  ONI_Label?: string;
}

export interface StationDailyPoint {
  wmo_id: string;
  date: string;
  temp_mean: number | null;
  prcp_sum: number | null;
  stationName: string;
  region: string;
  stationLabel: string;
}

export interface StationSummaryRow {
  stationLabel: string;
  region: string;
  tempMean: number | null;
  prcpSum: number | null;
}

const INTERP_COLS = ["temp", "tmin", "tmax", "rhum", "pres", "wspd"] as const;
type InterpCol = (typeof INTERP_COLS)[number];

export function classifyOni(oniValue: number | null | undefined): string {
  if (oniValue == null || Number.isNaN(oniValue)) {
    return "ไม่สามารถจัดประเภทได้";
  }
  if (oniValue >= 2.0) return "เอลนีโญรุนแรงมาก (Very Strong/Super El Niño)";
  if (oniValue >= 1.5) return "เอลนีโญรุนแรง (Strong)";
  if (oniValue >= 1.0) return "เอลนีโญปานกลาง (Moderate)";
  if (oniValue >= 0.5) return "เอลนีโญอ่อน (Weak)";
  if (oniValue <= -2.0) return "ลานีญารุนแรงมาก (Very Strong)";
  if (oniValue <= -1.5) return "ลานีญารุนแรง (Strong)";
  if (oniValue <= -1.0) return "ลานีญาปานกลาง (Moderate)";
  if (oniValue <= -0.5) return "ลานีญาอ่อน (Weak)";
  return "สภาวะเป็นกลาง (Neutral)";
}

/**
 * Linear fill for interior gaps of at most `maxGap` calendar days; longer gaps and edges stay null.
 */
export function interpolateShortGaps(
  values: readonly (number | null)[],
  maxGap = INTERPOLATE_LIMIT_DAYS,
): (number | null)[] {
  const n = values.length;
  const out: (number | null)[] = values.map((v) =>
    v != null && Number.isFinite(v) ? v : null,
  );

  let i = 0;
  while (i < n) {
    if (out[i] !== null) {
      i += 1;
      continue;
    }
    const start = i;
    while (i < n && out[i] === null) i += 1;
    const end = i; // first valid index after gap, or n
    const gapLen = end - start;
    const leftVal = start > 0 ? out[start - 1] : null;
    const rightVal = end < n ? out[end] : null;

    if (leftVal !== null && rightVal !== null && gapLen <= maxGap) {
      const span = gapLen + 1;
      for (let k = 0; k < gapLen; k += 1) {
        out[start + k] = leftVal + ((rightVal - leftVal) * (k + 1)) / span;
      }
    }
  }
  return out;
}

function parseIsoDayUtc(iso: string): number {
  const [y, m, d] = iso.split("-").map((s) => Number.parseInt(s, 10));
  return Date.UTC(y, m - 1, d);
}

function formatIsoDayUtc(ms: number): string {
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

const DAY_MS = 86_400_000;

function interpolateStationDaily(
  series: StationDailySeries,
  maxGap = INTERPOLATE_LIMIT_DAYS,
): DailyObservation[] {
  const byDate = new Map<string, DailyObservation>();
  for (const row of series.rows) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date)) continue;
    byDate.set(row.date, row); // keep last on duplicate date
  }
  if (byDate.size === 0) return [];

  const dates = Array.from(byDate.keys()).sort();
  const minMs = parseIsoDayUtc(dates[0]);
  const maxMs = parseIsoDayUtc(dates[dates.length - 1]);
  const totalDays = Math.round((maxMs - minMs) / DAY_MS) + 1;

  const calendarDates: string[] = new Array(totalDays);
  const colArrays: Record<InterpCol, (number | null)[]> = {
    temp: new Array(totalDays),
    tmin: new Array(totalDays),
    tmax: new Array(totalDays),
    rhum: new Array(totalDays),
    pres: new Array(totalDays),
    wspd: new Array(totalDays),
  };
  const prcpArr: (number | null)[] = new Array(totalDays);

  for (let idx = 0; idx < totalDays; idx += 1) {
    const iso = formatIsoDayUtc(minMs + idx * DAY_MS);
    calendarDates[idx] = iso;
    const obs = byDate.get(iso);
    for (const col of INTERP_COLS) {
      colArrays[col][idx] = obs ? obs[col] : null;
    }
    // Missing rain stays missing: counting it as 0 mm would pull the averages down.
    prcpArr[idx] = obs ? obs.prcp : null;
  }

  for (const col of INTERP_COLS) {
    colArrays[col] = interpolateShortGaps(colArrays[col], maxGap);
  }

  const cleaned: DailyObservation[] = new Array(totalDays);
  for (let idx = 0; idx < totalDays; idx += 1) {
    cleaned[idx] = {
      date: calendarDates[idx],
      temp: colArrays.temp[idx],
      tmin: colArrays.tmin[idx],
      tmax: colArrays.tmax[idx],
      rhum: colArrays.rhum[idx],
      prcp: prcpArr[idx],
      wspd: colArrays.wspd[idx],
      pres: colArrays.pres[idx],
    };
  }
  return cleaned;
}

interface RunningAcc {
  tempSum: number;
  tempN: number;
  tminSum: number;
  tminN: number;
  tmaxSum: number;
  tmaxN: number;
  rhumSum: number;
  rhumN: number;
  prcpSum: number;
  prcpN: number;
  wspdSum: number;
  wspdN: number;
  presSum: number;
  presN: number;
}

function emptyAcc(): RunningAcc {
  return {
    tempSum: 0,
    tempN: 0,
    tminSum: 0,
    tminN: 0,
    tmaxSum: 0,
    tmaxN: 0,
    rhumSum: 0,
    rhumN: 0,
    prcpSum: 0,
    prcpN: 0,
    wspdSum: 0,
    wspdN: 0,
    presSum: 0,
    presN: 0,
  };
}

export function buildMonthlyWeather(seriesList: readonly StationDailySeries[]): MonthlyWeatherRow[] {
  if (seriesList.length === 0) {
    throw new Error("ไม่มีข้อมูลสถานีที่สามารถนำมารวมได้");
  }

  // Group duplicate wmoIds together before per-station daily calendar interpolation.
  const groupedByStation = new Map<string, DailyObservation[]>();
  for (const s of seriesList) {
    const bucket = groupedByStation.get(s.wmoId) ?? [];
    bucket.push(...s.rows);
    groupedByStation.set(s.wmoId, bucket);
  }

  const dailyByDate = new Map<string, RunningAcc>();
  for (const [wmoId, rows] of groupedByStation.entries()) {
    const cleaned = interpolateStationDaily({ wmoId, rows }, INTERPOLATE_LIMIT_DAYS);
    for (const row of cleaned) {
      let acc = dailyByDate.get(row.date);
      if (!acc) {
        acc = emptyAcc();
        dailyByDate.set(row.date, acc);
      }
      if (row.temp != null) {
        acc.tempSum += row.temp;
        acc.tempN += 1;
      }
      if (row.tmin != null) {
        acc.tminSum += row.tmin;
        acc.tminN += 1;
      }
      if (row.tmax != null) {
        acc.tmaxSum += row.tmax;
        acc.tmaxN += 1;
      }
      if (row.rhum != null) {
        acc.rhumSum += row.rhum;
        acc.rhumN += 1;
      }
      if (row.prcp != null) {
        acc.prcpSum += row.prcp;
        acc.prcpN += 1;
      }
      if (row.wspd != null) {
        acc.wspdSum += row.wspd;
        acc.wspdN += 1;
      }
      if (row.pres != null) {
        acc.presSum += row.pres;
        acc.presN += 1;
      }
    }
  }

  if (dailyByDate.size === 0) {
    throw new Error("ไม่พบข้อมูลวันที่ที่ถูกต้องหลังจากทำความสะอาด");
  }

  interface MonthlyAcc {
    tempSum: number;
    tempN: number;
    tmaxMax: number;
    tmaxN: number;
    tminMin: number;
    tminN: number;
    rhumSum: number;
    rhumN: number;
    wspdSum: number;
    wspdN: number;
    presSum: number;
    presN: number;
    prcpSum: number;
    prcpN: number;
    rainyDays: number;
  }

  const byMonth = new Map<string, MonthlyAcc>();
  const sortedDates = Array.from(dailyByDate.keys()).sort();

  for (const date of sortedDates) {
    const d = dailyByDate.get(date)!;
    const ym = date.slice(0, 7);
    let m = byMonth.get(ym);
    if (!m) {
      m = {
        tempSum: 0,
        tempN: 0,
        tmaxMax: -Infinity,
        tmaxN: 0,
        tminMin: Infinity,
        tminN: 0,
        rhumSum: 0,
        rhumN: 0,
        wspdSum: 0,
        wspdN: 0,
        presSum: 0,
        presN: 0,
        prcpSum: 0,
        prcpN: 0,
        rainyDays: 0,
      };
      byMonth.set(ym, m);
    }

    if (d.tempN > 0) {
      m.tempSum += d.tempSum / d.tempN;
      m.tempN += 1;
    }
    if (d.tmaxN > 0) {
      const val = d.tmaxSum / d.tmaxN;
      if (val > m.tmaxMax) m.tmaxMax = val;
      m.tmaxN += 1;
    }
    if (d.tminN > 0) {
      const val = d.tminSum / d.tminN;
      if (val < m.tminMin) m.tminMin = val;
      m.tminN += 1;
    }
    if (d.rhumN > 0) {
      m.rhumSum += d.rhumSum / d.rhumN;
      m.rhumN += 1;
    }
    if (d.wspdN > 0) {
      m.wspdSum += d.wspdSum / d.wspdN;
      m.wspdN += 1;
    }
    if (d.presN > 0) {
      m.presSum += d.presSum / d.presN;
      m.presN += 1;
    }
    if (d.prcpN > 0) {
      const dailyPrcp = d.prcpSum / d.prcpN;
      m.prcpSum += dailyPrcp;
      m.prcpN += 1;
      if (dailyPrcp > 0.5) m.rainyDays += 1;
    }
  }

  return Array.from(byMonth.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([year_month, m]) => ({
      year_month,
      temp_mean: m.tempN > 0 ? m.tempSum / m.tempN : null,
      tmax_max: m.tmaxN > 0 ? m.tmaxMax : null,
      tmin_min: m.tminN > 0 ? m.tminMin : null,
      rhum_mean: m.rhumN > 0 ? m.rhumSum / m.rhumN : null,
      wspd_mean: m.wspdN > 0 ? m.wspdSum / m.wspdN : null,
      pres_mean: m.presN > 0 ? m.presSum / m.presN : null,
      prcp_sum: m.prcpN > 0 ? m.prcpSum : null,
      rainy_days: m.prcpN > 0 ? m.rainyDays : null,
    }));
}

export function mergeOniLabels(
  monthly: readonly MonthlyWeatherRow[],
  oniRows: readonly OniRow[],
): MonthlyWeatherRow[] {
  const oniMap = new Map<string, number>();
  for (const r of oniRows) {
    oniMap.set(r.year_month, r.ONI_Index);
  }
  return monthly.map((row) => {
    const val = oniMap.has(row.year_month) ? oniMap.get(row.year_month)! : null;
    return {
      ...row,
      ONI_Index: val,
      ONI_Label: classifyOni(val),
    };
  });
}

export function buildStationDaily(
  seriesList: readonly StationDailySeries[],
  stationLookup: Record<string, StationInfo>,
): { daily: StationDailyPoint[]; summary: StationSummaryRow[] } {
  const daily: StationDailyPoint[] = [];
  const summary: StationSummaryRow[] = [];

  for (const series of seriesList) {
    const info = stationLookup[series.wmoId];
    const stationName = info?.name ?? `สถานี ${series.wmoId}`;
    const region = info?.region ?? "ไม่ทราบภูมิภาค";
    const stationLabel = `${stationName} (${series.wmoId})`;

    const byDate = new Map<
      string,
      { tempSum: number; tempN: number; prcpSum: number; prcpN: number }
    >();
    for (const row of series.rows) {
      let acc = byDate.get(row.date);
      if (!acc) {
        acc = { tempSum: 0, tempN: 0, prcpSum: 0, prcpN: 0 };
        byDate.set(row.date, acc);
      }
      if (row.temp != null) {
        acc.tempSum += row.temp;
        acc.tempN += 1;
      }
      if (row.prcp != null) {
        acc.prcpSum += row.prcp;
        acc.prcpN += 1;
      }
    }

    let stationTempSum = 0;
    let stationTempN = 0;
    let stationPrcpSum = 0;
    let stationPrcpN = 0;

    for (const date of Array.from(byDate.keys()).sort()) {
      const acc = byDate.get(date)!;
      const tempMean = acc.tempN > 0 ? acc.tempSum / acc.tempN : null;
      const prcpSum = acc.prcpN > 0 ? acc.prcpSum : null;
      if (tempMean != null) {
        stationTempSum += tempMean;
        stationTempN += 1;
      }
      if (prcpSum != null) {
        stationPrcpSum += prcpSum;
        stationPrcpN += 1;
      }
      daily.push({
        wmo_id: series.wmoId,
        date,
        temp_mean: tempMean,
        prcp_sum: prcpSum,
        stationName,
        region,
        stationLabel,
      });
    }

    summary.push({
      stationLabel,
      region,
      tempMean: stationTempN > 0 ? stationTempSum / stationTempN : null,
      prcpSum: stationPrcpN > 0 ? stationPrcpSum : null,
    });
  }

  summary.sort((a, b) => a.region.localeCompare(b.region) || a.stationLabel.localeCompare(b.stationLabel));
  return { daily, summary };
}

function csvEscape(val: unknown): string {
  if (val == null) return "";
  const str = String(val);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function toCsv(monthly: readonly MonthlyWeatherRow[]): string {
  const hasOni = monthly.some((r) => "ONI_Index" in r);
  const cols = [
    "year_month",
    "temp_mean",
    "tmax_max",
    "tmin_min",
    "rhum_mean",
    "wspd_mean",
    "pres_mean",
    "prcp_sum",
    "rainy_days",
    ...(hasOni ? ["ONI_Index", "ONI_Label"] : []),
  ] as const;

  const lines = [cols.join(",")];
  for (const row of monthly) {
    const rec = row as unknown as Record<string, unknown>;
    lines.push(cols.map((c) => csvEscape(rec[c])).join(","));
  }
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

export async function toExcelBytes(monthly: readonly MonthlyWeatherRow[]): Promise<Uint8Array> {
  const { default: writeXlsxFile } = await import("write-excel-file");
  type Row = import("write-excel-file").Row;
  type SheetData = import("write-excel-file").SheetData;
  const hasOni = monthly.some((r) => "ONI_Index" in r);

  type ColSpec = {
    key: keyof MonthlyWeatherRow;
    type: StringConstructor | NumberConstructor;
  };
  const cols: ColSpec[] = [
    { key: "year_month", type: String },
    { key: "temp_mean", type: Number },
    { key: "tmax_max", type: Number },
    { key: "tmin_min", type: Number },
    { key: "rhum_mean", type: Number },
    { key: "wspd_mean", type: Number },
    { key: "pres_mean", type: Number },
    { key: "prcp_sum", type: Number },
    { key: "rainy_days", type: Number },
    ...(hasOni
      ? [
          { key: "ONI_Index" as const, type: Number },
          { key: "ONI_Label" as const, type: String },
        ]
      : []),
  ];

  const headerRow: Row = cols.map((c) => ({ value: c.key, fontWeight: "bold" }));
  const dataRows: Row[] = monthly.map((row) =>
    cols.map((c) => {
      const val = row[c.key];
      if (val == null || (typeof val === "number" && Number.isNaN(val))) {
        return { value: undefined };
      }
      return { type: c.type, value: val };
    }),
  );

  const sheetData: SheetData = [headerRow, ...dataRows];
  const blob = await writeXlsxFile(sheetData, { sheet: "Sheet1" });
  return new Uint8Array(await blob.arrayBuffer());
}
