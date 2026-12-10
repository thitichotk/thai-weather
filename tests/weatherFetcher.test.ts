import { describe, expect, it } from "vitest";
import localStationsRaw from "../stations.json";
import meteostatCatalogRaw from "../meteostat_stations.json";
import { parseOniHtml } from "../worker/oni";
import {
  REGION_COLORS,
  isoProvinceToRegion,
  mergeStationCatalogs,
  normalizeLocalStations,
  type MeteostatCatalogEntry,
} from "../worker/stations";
import { handleApiRequest } from "../worker/index";
import {
  fetchStationsParallel,
  findFallbackStations,
  parseMeteostatDailyCsv,
} from "../src/weatherFetcher";

describe("station catalogs and NOAA ONI parsing", () => {
  it("validates local stations.json within Thailand bounds", () => {
    const stations = normalizeLocalStations(localStationsRaw as Record<string, unknown>);
    expect(Object.keys(stations).length).toBeGreaterThanOrEqual(131);
    expect(stations["48477"]).toBeDefined();
    expect(stations["48401"].region).toBe("ภาคกลาง");
    expect(stations["48429"].name).toBe("สถานีอุตุนิยมวิทยาสนามบินสุวรรณภูมิ");

    for (const [wmoId, info] of Object.entries(stations)) {
      expect(/^\d+$/.test(wmoId)).toBe(true);
      expect(info.region in REGION_COLORS).toBe(true);
      expect(info.lat).toBeGreaterThanOrEqual(5.0);
      expect(info.lat).toBeLessThanOrEqual(21.0);
      expect(info.lon).toBeGreaterThanOrEqual(97.0);
      expect(info.lon).toBeLessThanOrEqual(106.0);
    }
  });

  it("maps ISO 3166-2:TH province codes to all six Thai regions", () => {
    expect(isoProvinceToRegion("50")).toBe("ภาคเหนือ");
    expect(isoProvinceToRegion("40")).toBe("ภาคตะวันออกเฉียงเหนือ");
    expect(isoProvinceToRegion("63")).toBe("ภาคตะวันตก");
    expect(isoProvinceToRegion("20")).toBe("ภาคตะวันออก");
    expect(isoProvinceToRegion("10")).toBe("ภาคกลาง");
    expect(isoProvinceToRegion("83")).toBe("ภาคใต้");
    expect(isoProvinceToRegion(null)).toBeNull();
  });

  it("preserves local Thai metadata while merging TMD and Meteostat stations", () => {
    const local = {
      "48455": {
        name: "กรุงเทพฯ (ท้องถิ่น)",
        address: "คลองเตย",
        lat: 13.7245,
        lon: 100.5633,
        region: "ภาคกลาง",
      },
    };
    const tmd = {
      "48455": {
        name: "สถานีอุตุนิยมวิทยากรุงเทพมหานคร",
        address: "กรุงเทพมหานคร",
        lat: 13.72,
        lon: 100.56,
        region: "ภาคกลาง",
      },
      "48999": {
        name: "สถานีอุตุนิยมวิทยาใหม่",
        address: "จ.ชลบุรี",
        lat: 13.3,
        lon: 100.9,
        region: "ภาคตะวันออก",
      },
    };
    const ms: MeteostatCatalogEntry[] = [
      {
        id: "48455",
        wmo: "48455",
        name: "Bangkok",
        country: "TH",
        region: "ภาคกลาง",
        lat: 13.73,
        lon: 100.57,
        dailyStart: 1951,
        dailyEnd: 2026,
      },
      {
        id: "48998",
        wmo: "48998",
        name: "New Meteostat Station",
        country: "TH",
        region: "ภาคเหนือ",
        lat: 18.8,
        lon: 99.0,
        dailyStart: 2000,
        dailyEnd: 2026,
      },
    ];
    const merged = mergeStationCatalogs(local, tmd, ms);
    expect(merged["48455"].name).toBe("กรุงเทพฯ (ท้องถิ่น)");
    expect(merged["48455"].in_meteostat).toBe(true);
    expect(merged["48999"].in_meteostat).toBe(false);
    expect(merged["48998"].region).toBe("ภาคเหนือ");
  });

  it("parses NOAA ONI HTML safely even with nested outer tables, repeated headers, and footnotes", () => {
    const html = `
      <table id="outer"><tr><td>
        <table border="1">
          <tr><td><strong>Year</strong></td><td><strong>DJF</strong></td><td><strong>JFM</strong></td><td><strong>FMA</strong></td></tr>
          <tr><td>2024</td><td> 1.8 </td><td>1.5</td><td>-99.9</td></tr>
          <tr><td>Year</td><td>DJF</td><td>JFM</td><td>FMA</td></tr>
          <tr><td>2025</td><td>-0.6</td><td>*</td><td>&nbsp;</td></tr>
          <tr><td>Note:</td><td>ERSSTv6</td><td></td><td></td></tr>
        </table>
      </td></tr></table>
    `;
    const rows = parseOniHtml(html);
    expect(rows).toEqual([
      { year_month: "2024-01", ONI_Index: 1.8 },
      { year_month: "2024-02", ONI_Index: 1.5 },
      { year_month: "2025-01", ONI_Index: -0.6 },
    ]);
  });

  it("finds nearest fallback stations within 50 km and parses Meteostat daily CSV", () => {
    const catalog = meteostatCatalogRaw as MeteostatCatalogEntry[];
    expect(catalog.length).toBeGreaterThanOrEqual(120);
    const fallbacks = findFallbackStations("48455", 13.7245, 100.5633, catalog, 3);
    expect(fallbacks.length).toBeGreaterThan(0);
    expect(fallbacks.every((c) => c.id !== "48455")).toBe(true);

    const csv = [
      "year,month,day,temp,temp_source,tmin,tmin_source,tmax,tmax_source,rhum,rhum_source,prcp,prcp_source,wspd,wspd_source,pres,pres_source",
      "2024,1,1,30.0,a,25.9,a,34.5,a,63,a,0.0,a,2.3,a,1011.3,a",
      "2024,1,2,29.5,a,25.0,a,34.0,a,,a,,a,2.4,a,1011.0,a",
    ].join("\n");
    const parsed = parseMeteostatDailyCsv(csv, "2024-01-01", "2024-01-01");
    expect(parsed).toHaveLength(1);
    expect(parsed[0].temp).toBe(30.0);
    expect(parsed[0].rhum).toBe(63);
  });

  it("deduplicates fallback stations so the same source is never averaged twice", async () => {
    const empty = await fetchStationsParallel({
      stations: {},
      fallbackCatalog: [],
      startDate: "2025-01-01",
      endDate: "2025-01-02",
    });
    expect(empty.weatherSeries).toEqual([]);

    const stations = {
      "48455": { name: "Bangkok", address: "BKK", lat: 13.7, lon: 100.5, region: "ภาคกลาง" },
      "48454": { name: "Port", address: "BKK", lat: 13.7, lon: 100.5, region: "ภาคกลาง" },
    };

    const outcome = await fetchStationsParallel({
      stations,
      fallbackCatalog: [],
      startDate: "2025-01-01",
      endDate: "2025-01-01",
      fetchOne: async (wmoId, info) => {
        const isPrimary = wmoId === "48455";
        return {
          ok: true,
          series: {
            wmoId,
            rows: [
              {
                date: "2025-01-01",
                temp: 30.0,
                tmin: null,
                tmax: null,
                rhum: null,
                prcp: null,
                wspd: null,
                pres: null,
              },
            ],
          },
          sourceId: "48455",
          fetchedStation: {
            stationName: info.name,
            address: info.address,
            region: info.region,
            lat: info.lat,
            lon: info.lon,
            wmoDisplay: isPrimary ? wmoId : `${wmoId} → 48455`,
            sourceLabel: isPrimary ? "สถานีหลัก" : "สถานีใกล้เคียง (Fallback)",
            source: isPrimary ? "wmo" : "fallback",
          },
          stationResult: {
            wmoId,
            stationName: info.name,
            status: "สำเร็จ",
            sourceLabel: isPrimary ? "สถานีหลัก" : "สถานีใกล้เคียง (Fallback)",
            detail: "",
          },
        };
      },
    });

    expect(outcome.weatherSeries).toHaveLength(1);
    expect(outcome.fetchedStations).toHaveLength(1);
    expect(outcome.failedStations).toHaveLength(1);
    expect(outcome.failedStations[0].reason).toBe("duplicate");
  });

  it("serves /api/stations with offline fallback when TMD API is unreachable", async () => {
    const failingFetch: typeof fetch = async () => {
      throw new Error("network down");
    };
    const res = await handleApiRequest(
      new Request("https://thaiweather.thitichotk.com/api/stations"),
      {},
      undefined,
      failingFetch,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toContain("max-age=86400");
    const body = (await res.json()) as { stations: Record<string, unknown>; sources: string[] };
    expect(Object.keys(body.stations).length).toBeGreaterThanOrEqual(131);
    expect(body.sources).toContain("stations.json");
    expect(body.sources).toContain("Meteostat");
  });
});
