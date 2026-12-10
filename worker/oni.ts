import { USER_AGENT } from "./stations";

export const ONI_SOURCE_URL =
  "https://www.cpc.ncep.noaa.gov/products/analysis_monitoring/enso/oni/v6/";
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_RETRIES = 3;
const BASE_BACKOFF_MS = 1_000;

export interface OniRow {
  year_month: string;
  ONI_Index: number;
}

const SEASON_TO_MONTH: Record<string, number> = {
  DJF: 1,
  JFM: 2,
  FMA: 3,
  MAM: 4,
  AMJ: 5,
  MJJ: 6,
  JJA: 7,
  JAS: 8,
  ASO: 9,
  SON: 10,
  OND: 11,
  NDJ: 12,
};

function stripHtml(raw: string): string {
  return raw
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Parse NOAA's ONI HTML page at the <tr> row level so deeply nested legacy layout <table> tags never break extraction.
 */
export function parseOniHtml(html: string): OniRow[] {
  const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  const cellRe = /<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi;

  let activeColumns: string[] | null = null;
  const byMonth = new Map<string, number>();

  let rowMatch: RegExpExecArray | null;
  while ((rowMatch = rowRe.exec(html)) !== null) {
    const cells: string[] = [];
    cellRe.lastIndex = 0;
    let cellMatch: RegExpExecArray | null;
    while ((cellMatch = cellRe.exec(rowMatch[1])) !== null) {
      cells.push(stripHtml(cellMatch[1]));
    }
    if (cells.length < 2) continue;

    if (cells[0] === "Year" && cells.some((c) => c in SEASON_TO_MONTH)) {
      activeColumns = cells;
      continue;
    }

    if (!activeColumns) continue;
    if (!/^\d{4}$/.test(cells[0])) continue;

    const year = Number.parseInt(cells[0], 10);
    for (let i = 1; i < Math.min(cells.length, activeColumns.length); i += 1) {
      const month = SEASON_TO_MONTH[activeColumns[i]];
      if (!month) continue;
      const valueStr = cells[i].trim();
      if (!valueStr || !/^[+-]?\d+(?:\.\d+)?$/.test(valueStr)) continue;
      const val = Number.parseFloat(valueStr);
      if (!Number.isFinite(val) || Math.abs(val) >= 10) continue;
      const ym = `${year}-${String(month).padStart(2, "0")}`;
      byMonth.set(ym, val);
    }
  }

  if (byMonth.size === 0) {
    throw new Error("ไม่พบตารางข้อมูล ONI จากแหล่งข้อมูล NOAA");
  }

  return Array.from(byMonth.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([year_month, ONI_Index]) => ({ year_month, ONI_Index }));
}

export async function fetchOniData(fetcher: typeof fetch = fetch): Promise<OniRow[]> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt += 1) {
    try {
      const res = await fetcher(ONI_SOURCE_URL, {
        headers: { "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!res.ok) {
        throw new Error(`NOAA ONI HTTP ${res.status}`);
      }
      return parseOniHtml(await res.text());
    } catch (err) {
      lastError = err;
      if (attempt < MAX_RETRIES) {
        await new Promise((r) => setTimeout(r, BASE_BACKOFF_MS * 2 ** (attempt - 1)));
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
