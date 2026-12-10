import { describe, expect, it } from "vitest";
import {
  buildMonthlyWeather,
  classifyOni,
  interpolateShortGaps,
  mergeOniLabels,
  toCsv,
  toExcelBytes,
  type DailyObservation,
  type StationDailySeries,
} from "../src/dataProcessing";

function makeObs(
  date: string,
  overrides: Partial<Omit<DailyObservation, "date">> = {},
): DailyObservation {
  return {
    date,
    temp: null,
    tmin: null,
    tmax: null,
    rhum: null,
    prcp: null,
    wspd: null,
    pres: null,
    ...overrides,
  };
}

function makeStation(
  wmoId: string,
  prcpList: (number | null)[],
  temp = 27.0,
  startDay = 1,
): StationDailySeries {
  return {
    wmoId,
    rows: prcpList.map((prcp, idx) =>
      makeObs(`2025-01-${String(startDay + idx).padStart(2, "0")}`, { temp, prcp }),
    ),
  };
}

describe("dataProcessing cleaning and aggregation rules", () => {
  it("fills short interior gaps (<=14 days) linearly and leaves long gaps and edges empty", () => {
    const input: (number | null)[] = [
      null,
      1.0,
      null,
      3.0,
      ...Array<null>(15).fill(null),
      5.0,
      null,
    ];
    const out = interpolateShortGaps(input, 14);
    expect(out[2]).toBe(2.0);
    expect(out.slice(4, 19).every((v) => v === null)).toBe(true);
    expect(out[0]).toBeNull();
    expect(out[20]).toBeNull();
  });

  it("never counts missing rain as zero", () => {
    const monthly = buildMonthlyWeather([
      makeStation("A", [10.0, 0.0]),
      makeStation("B", [null, 0.0]),
    ]);
    expect(monthly[0].prcp_sum).toBe(10.0);
    expect(monthly[0].rainy_days).toBe(1);
  });

  it("keeps a month without any rain readings empty", () => {
    const monthly = buildMonthlyWeather([makeStation("A", [null, null])]);
    expect(monthly.every((r) => r.prcp_sum === null && r.rainy_days === null)).toBe(true);
  });

  it("does not fabricate leading or trailing missing months", () => {
    const series: StationDailySeries = {
      wmoId: "A",
      rows: [
        makeObs("2025-01-15", { temp: 26.0, prcp: null }),
        makeObs("2025-02-15", { temp: 27.0, prcp: 25.0 }),
        makeObs("2025-03-15", { temp: 28.0, prcp: null }),
      ],
    };
    const byMonth = new Map(buildMonthlyWeather([series]).map((r) => [r.year_month, r]));
    expect(byMonth.get("2025-01")?.prcp_sum).toBeNull();
    expect(byMonth.get("2025-02")?.prcp_sum).toBe(25.0);
    expect(byMonth.get("2025-03")?.prcp_sum).toBeNull();
  });

  it("counts omitted dates as calendar days for 14-day interpolation", () => {
    const s1: StationDailySeries = {
      wmoId: "A",
      rows: [
        makeObs("2025-01-01", { temp: 20.0, prcp: 0.0 }),
        makeObs("2025-01-20", { temp: null, prcp: 0.0 }),
        makeObs("2025-01-21", { temp: 30.0, prcp: 0.0 }),
      ],
    };
    expect(buildMonthlyWeather([s1])[0].temp_mean).toBe(25.0);

    const s2: StationDailySeries = {
      wmoId: "A",
      rows: [
        makeObs("2025-01-01", { temp: 20.0 }),
        makeObs("2025-02-15", { temp: null }),
        makeObs("2025-03-31", { temp: 30.0 }),
      ],
    };
    const byMonth = new Map(buildMonthlyWeather([s2]).map((r) => [r.year_month, r]));
    expect(byMonth.get("2025-02")?.temp_mean).toBeNull();
  });

  it("classifies ONI thresholds and merges ONI labels", () => {
    expect(classifyOni(2.0)).toContain("Very Strong/Super El Niño");
    expect(classifyOni(1.5)).toContain("Strong");
    expect(classifyOni(1.0)).toContain("Moderate");
    expect(classifyOni(0.5)).toContain("Weak");
    expect(classifyOni(0.0)).toContain("Neutral");
    expect(classifyOni(-0.5)).toContain("Weak");
    expect(classifyOni(-1.0)).toContain("Moderate");
    expect(classifyOni(-1.5)).toContain("Strong");
    expect(classifyOni(-2.1)).toContain("Very Strong");
    expect(classifyOni(null)).toBe("ไม่สามารถจัดประเภทได้");

    const monthly = buildMonthlyWeather([
      {
        wmoId: "A",
        rows: [makeObs("2025-01-01", { temp: 26 }), makeObs("2025-02-01", { temp: 27 })],
      },
    ]);
    const merged = mergeOniLabels(monthly, [{ year_month: "2025-01", ONI_Index: 1.2 }]);
    expect(merged[0].ONI_Label).toContain("Moderate");
    expect(merged[1].ONI_Label).toBe("ไม่สามารถจัดประเภทได้");
  });

  it("exports UTF-8 BOM CSV and valid OOXML Excel bytes", async () => {
    const monthly = mergeOniLabels(
      buildMonthlyWeather([makeStation("A", [12.5, 0.0], 27.5)]),
      [{ year_month: "2025-01", ONI_Index: 0.8 }],
    );
    const csv = toCsv(monthly);
    expect(csv.startsWith("\uFEFFyear_month,")).toBe(true);
    expect(csv).toContain("2025-01");

    const xlsx = await toExcelBytes(monthly);
    expect(xlsx[0]).toBe(0x50); // 'P'
    expect(xlsx[1]).toBe(0x4b); // 'K' (ZIP/OOXML header)
  });
});
