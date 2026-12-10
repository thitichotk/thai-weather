import { REGION_COLORS } from "../worker/stations";
import type { MonthlyWeatherRow, StationDailyPoint } from "./dataProcessing";
import type { FetchedStationMeta } from "./weatherFetcher";

const BOT_FONT = "Sarabun, 'Noto Sans Thai', 'Segoe UI', system-ui, sans-serif";
const BOT_GRID = "#e3e6ea";
const BOT_ZERO = "#ced2d8";
const BOT_AXIS = "#545c66";
const BOT_INK = "#23282e";
const BOT_BRAND = "#0f2a52";

export const BOT_COLORWAY = [
  "#1f7fd6",
  "#a97c1f",
  "#2a7d4f",
  "#c0342a",
  "#4a3aa7",
  "#1a9e8f",
  "#1c4a80",
  "#5bb8e8",
  "#6d7580",
  "#14345f",
];

let plotlyPromise: Promise<typeof import("plotly.js-dist-min").default> | null = null;

async function getPlotly() {
  if (!plotlyPromise) {
    plotlyPromise = import("plotly.js-dist-min").then((m) => m.default ?? (m as unknown as typeof import("plotly.js-dist-min").default));
  }
  return plotlyPromise;
}

function baseAxisStyle(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    gridcolor: BOT_GRID,
    zerolinecolor: BOT_ZERO,
    linecolor: BOT_GRID,
    tickfont: { family: BOT_FONT, color: BOT_AXIS },
    title: { font: { family: BOT_FONT, color: BOT_AXIS } },
    ...extra,
  };
}

export async function renderMonthlyChart(
  el: HTMLElement,
  monthly: readonly MonthlyWeatherRow[],
): Promise<void> {
  const Plotly = await getPlotly();
  const hasOni = monthly.some((r) => r.ONI_Index != null);
  const mode = monthly.length <= 2 ? "lines+markers" : "lines";
  const x = monthly.map((r) => r.year_month);

  const traces: Record<string, unknown>[] = [
    {
      type: "scatter",
      x,
      y: monthly.map((r) => r.prcp_sum),
      name: "ปริมาณฝน (mm)",
      mode,
      fill: "tozeroy",
      line: { color: "#1f7fd6", width: 2 },
      fillcolor: "rgba(31, 127, 214, 0.16)",
      xaxis: "x",
      yaxis: "y",
    },
    {
      type: "scatter",
      x,
      y: monthly.map((r) => r.temp_mean),
      name: "อุณหภูมิเฉลี่ย (°C)",
      mode,
      line: { color: "#a97c1f", width: 2 },
      xaxis: "x",
      yaxis: "y2",
    },
  ];

  const annotations: Record<string, unknown>[] = [
    {
      text: "ปริมาณฝนรวม (mm)",
      x: 0.5,
      y: hasOni ? 1.0 : 1.0,
      xref: "paper",
      yref: "paper",
      showarrow: false,
      xanchor: "center",
      yanchor: "bottom",
      font: { family: BOT_FONT, size: 13, color: BOT_BRAND },
    },
    {
      text: "อุณหภูมิเฉลี่ย (°C)",
      x: 0.5,
      y: hasOni ? 0.64 : 0.45,
      xref: "paper",
      yref: "paper",
      showarrow: false,
      xanchor: "center",
      yanchor: "bottom",
      font: { family: BOT_FONT, size: 13, color: BOT_BRAND },
    },
  ];

  const shapes: Record<string, unknown>[] = [];
  if (hasOni) {
    traces.push({
      type: "scatter",
      x,
      y: monthly.map((r) => r.ONI_Index ?? null),
      name: "ดัชนี ONI",
      mode,
      line: { color: "#c0342a", width: 2, dash: "dot" },
      customdata: monthly.map((r) => r.ONI_Label ?? ""),
      hovertemplate: "เดือน: %{x}<br>ดัชนี ONI: %{y:.2f}<br>ผลการจัดประเภท: %{customdata}<extra></extra>",
      xaxis: "x",
      yaxis: "y3",
    });
    annotations.push({
      text: "ดัชนี ONI (เอลนีโญ / ลานีญา)",
      x: 0.5,
      y: 0.28,
      xref: "paper",
      yref: "paper",
      showarrow: false,
      xanchor: "center",
      yanchor: "bottom",
      font: { family: BOT_FONT, size: 13, color: BOT_BRAND },
    });
    shapes.push(
      {
        type: "line",
        xref: "paper",
        x0: 0,
        x1: 1,
        yref: "y3",
        y0: 0.5,
        y1: 0.5,
        line: { color: "#c0342a", width: 1, dash: "dash" },
        opacity: 0.4,
      },
      {
        type: "line",
        xref: "paper",
        x0: 0,
        x1: 1,
        yref: "y3",
        y0: -0.5,
        y1: -0.5,
        line: { color: "#2a7d4f", width: 1, dash: "dash" },
        opacity: 0.4,
      },
    );
  }

  const layout: Record<string, unknown> = {
    height: hasOni ? 660 : 480,
    hovermode: "x unified",
    showlegend: false,
    title: {
      text: "สถิติสภาพอากาศรายเดือนเทียบดัชนี ONI",
      font: { family: BOT_FONT, size: 16, color: BOT_BRAND },
    },
    font: { family: BOT_FONT, size: 13, color: BOT_AXIS },
    paper_bgcolor: "#ffffff",
    plot_bgcolor: "#ffffff",
    hoverlabel: { font: { family: BOT_FONT, size: 12 } },
    margin: { l: 56, r: 24, t: 64, b: 84 },
    xaxis: baseAxisStyle({
      rangeslider: { visible: true, thickness: 0.06 },
      anchor: hasOni ? "y3" : "y2",
    }),
    yaxis: baseAxisStyle({
      domain: hasOni ? [0.72, 0.98] : [0.54, 0.98],
      title: { text: "mm", font: { family: BOT_FONT, color: BOT_AXIS } },
    }),
    yaxis2: baseAxisStyle({
      domain: hasOni ? [0.36, 0.62] : [0.0, 0.44],
      title: { text: "°C", font: { family: BOT_FONT, color: BOT_AXIS } },
    }),
    ...(hasOni
      ? {
          yaxis3: baseAxisStyle({
            domain: [0.0, 0.26],
            title: { text: "ONI", font: { family: BOT_FONT, color: BOT_AXIS } },
          }),
        }
      : {}),
    annotations,
    shapes,
  };

  await Plotly.react(el, traces, layout, { responsive: true, displaylogo: false });
}

export async function renderStationLineChart(
  el: HTMLElement,
  points: readonly StationDailyPoint[],
  field: "temp_mean" | "prcp_sum",
  yTitle: string,
): Promise<void> {
  const Plotly = await getPlotly();
  const byStation = new Map<string, { x: string[]; y: (number | null)[]; name: string }>();
  for (const pt of points) {
    let bucket = byStation.get(pt.stationLabel);
    if (!bucket) {
      bucket = { x: [], y: [], name: pt.stationLabel };
      byStation.set(pt.stationLabel, bucket);
    }
    bucket.x.push(pt.date);
    bucket.y.push(pt[field]);
  }

  const traces = Array.from(byStation.values()).map((series) => ({
    type: "scattergl",
    mode: "lines",
    name: series.name,
    x: series.x,
    y: series.y,
  }));

  const layout: Record<string, unknown> = {
    height: 420,
    font: { family: BOT_FONT, size: 13, color: BOT_AXIS },
    paper_bgcolor: "#ffffff",
    plot_bgcolor: "#ffffff",
    colorway: BOT_COLORWAY,
    legend: {
      title: { text: "สถานี" },
      font: { family: BOT_FONT, size: 12, color: BOT_INK },
      bgcolor: "rgba(255,255,255,0)",
    },
    hoverlabel: { font: { family: BOT_FONT, size: 12 } },
    margin: { l: 56, r: 24, t: 28, b: 48 },
    xaxis: baseAxisStyle({ title: { text: "วันที่", font: { family: BOT_FONT, color: BOT_AXIS } } }),
    yaxis: baseAxisStyle({ title: { text: yTitle, font: { family: BOT_FONT, color: BOT_AXIS } } }),
  };

  await Plotly.react(el, traces, layout, { responsive: true, displaylogo: false });
}

export async function renderStationMap(
  el: HTMLElement,
  fetchedStations: readonly FetchedStationMeta[],
): Promise<void> {
  const Plotly = await getPlotly();
  const regionOrder = Object.keys(REGION_COLORS);
  const byRegion = new Map<string, FetchedStationMeta[]>();
  for (const r of regionOrder) byRegion.set(r, []);
  for (const st of fetchedStations) {
    const list = byRegion.get(st.region) ?? [];
    list.push(st);
    byRegion.set(st.region, list);
  }

  const traces: Record<string, unknown>[] = [];
  for (const [region, list] of byRegion.entries()) {
    if (list.length === 0) continue;
    traces.push({
      type: "scattermap",
      name: region,
      lat: list.map((s) => s.lat),
      lon: list.map((s) => s.lon),
      mode: "markers",
      marker: { size: 10, color: REGION_COLORS[region] ?? "#1f7fd6" },
      text: list.map((s) => s.stationName),
      customdata: list.map((s) => [s.region, s.address, s.wmoDisplay, s.sourceLabel]),
      hovertemplate:
        "<b>%{text}</b><br>" +
        "ภูมิภาค: %{customdata[0]}<br>" +
        "ที่อยู่: %{customdata[1]}<br>" +
        "รหัสสถานี (WMO): %{customdata[2]}<br>" +
        "ละติจูด: %{lat:.4f}, ลองจิจูด: %{lon:.4f}<br>" +
        "แหล่งข้อมูล: %{customdata[3]}<extra></extra>",
    });
  }

  const avgLat = fetchedStations.reduce((acc, s) => acc + s.lat, 0) / fetchedStations.length;
  const avgLon = fetchedStations.reduce((acc, s) => acc + s.lon, 0) / fetchedStations.length;

  const layout: Record<string, unknown> = {
    height: 600,
    font: { family: BOT_FONT, size: 13, color: BOT_AXIS },
    legend: { font: { family: BOT_FONT, size: 12, color: BOT_INK } },
    hoverlabel: { font: { family: BOT_FONT, size: 12 } },
    margin: { r: 0, t: 0, l: 0, b: 0 },
    map: {
      style: "open-street-map",
      center: { lat: Number.isFinite(avgLat) ? avgLat : 13.7, lon: Number.isFinite(avgLon) ? avgLon : 100.5 },
      zoom: 4.8,
    },
  };

  await Plotly.react(el, traces, layout, { responsive: true, displaylogo: false });
}
