import "./styles.css";
import tmdLogoUrl from "../assets/TMD.png";
import noaaLogoUrl from "../assets/NOAA.png";
import type { OniRow } from "../worker/oni";
import {
  REGION_COLORS,
  type MeteostatCatalogEntry,
  type StationInfo,
  type StationsApiPayload,
} from "../worker/stations";
import { renderMonthlyChart, renderStationLineChart, renderStationMap } from "./charts";
import {
  buildMonthlyWeather,
  buildStationDaily,
  mergeOniLabels,
  toCsv,
  toExcelBytes,
  type MonthlyWeatherRow,
  type StationDailyPoint,
  type StationSummaryRow,
} from "./dataProcessing";
import {
  fetchStationsParallel,
  type FailedStationMeta,
  type FetchedStationMeta,
  type StationResultLog,
} from "./weatherFetcher";

const MIN_STATION_THRESHOLD = 3;
const LARGE_SELECTION_HINT = 40;
const STATION_CHART_DEFAULT_LIMIT = 10;

const INDICATOR_LABELS: Record<string, string> = {
  temp_mean: "อุณหภูมิเฉลี่ย (°C)",
  tmax_max: "สูงสุดของ Tmax เฉลี่ย (°C)",
  tmin_min: "ต่ำสุดของ Tmin เฉลี่ย (°C)",
  rhum_mean: "ความชื้น (%)",
  wspd_mean: "ความเร็วลม (km/h)",
  pres_mean: "ความกดอากาศ (hPa)",
  prcp_sum: "ปริมาณฝนรวม (mm)",
  rainy_days: "วันฝนตก",
};

interface SavedRun {
  runId: number;
  signature: string;
  monthly: MonthlyWeatherRow[];
  stationDaily: StationDailyPoint[];
  stationSummary: StationSummaryRow[];
  fetchedStations: FetchedStationMeta[];
  failedStations: FailedStationMeta[];
  stationResults: StationResultLog[];
  totalStations: number;
  selectedStationCount: number;
  isSubsetSelection: boolean;
  startDate: string;
  queryEndDate: string;
  oniError: string | null;
  selectedChartLabels: Set<string>;
  renderedTabs: Set<string>;
}

const tmdLogo = document.getElementById("tmd-logo") as HTMLImageElement;
const noaaLogo = document.getElementById("noaa-logo") as HTMLImageElement;
tmdLogo.src = tmdLogoUrl;
noaaLogo.src = noaaLogoUrl;

const catalogCaption = document.getElementById("catalog-caption") as HTMLParagraphElement;
const regionGrid = document.getElementById("region-grid") as HTMLDivElement;
const selectAllCheckbox = document.getElementById("select-all-stations") as HTMLInputElement;
const stationCountCaption = document.getElementById("station-count-caption") as HTMLParagraphElement;
const manualPicker = document.getElementById("manual-station-picker") as HTMLDivElement;
const stationSearch = document.getElementById("station-search") as HTMLInputElement;
const stationSelectFilteredBtn = document.getElementById("station-select-filtered") as HTMLButtonElement;
const stationClearAllBtn = document.getElementById("station-clear-all") as HTMLButtonElement;
const stationTagsEl = document.getElementById("station-tags") as HTMLDivElement;
const stationListEl = document.getElementById("station-list") as HTMLDivElement;
const startDateInput = document.getElementById("start-date") as HTMLInputElement;
const endDateInput = document.getElementById("end-date") as HTMLInputElement;
const selectionSummary = document.getElementById("selection-summary") as HTMLParagraphElement;
const largeSelectionHint = document.getElementById("large-selection-hint") as HTMLParagraphElement;
const runBtn = document.getElementById("run-btn") as HTMLButtonElement;
const cancelBtn = document.getElementById("cancel-btn") as HTMLButtonElement;

const alertsArea = document.getElementById("alerts-area") as HTMLDivElement;
const progressSection = document.getElementById("progress-section") as HTMLElement;
const progressTrack = progressSection.querySelector(".progress-track") as HTMLElement;
const progressFill = document.getElementById("progress-fill") as HTMLElement;
const statusText = document.getElementById("status-text") as HTMLParagraphElement;

const resultsSection = document.getElementById("results-section") as HTMLElement;
const staleNotice = document.getElementById("stale-notice") as HTMLParagraphElement;
const resultBanners = document.getElementById("result-banners") as HTMLDivElement;
const stationLogTable = document.getElementById("station-log-table") as HTMLTableElement;
const resultsBody = document.getElementById("results-body") as HTMLDivElement;
const metricStations = document.getElementById("metric-stations") as HTMLElement;
const metricMonths = document.getElementById("metric-months") as HTMLElement;
const metricTemp = document.getElementById("metric-temp") as HTMLElement;
const metricRain = document.getElementById("metric-rain") as HTMLElement;
const ensoCaption = document.getElementById("enso-caption") as HTMLParagraphElement;

const monthlyChartEl = document.getElementById("monthly-chart") as HTMLDivElement;
const monthlyTableEl = document.getElementById("monthly-table") as HTMLTableElement;
const stationChartFilterBox = document.getElementById("station-chart-filter-box") as HTMLDivElement;
const stationChartCheckboxes = document.getElementById("station-chart-checkboxes") as HTMLDivElement;
const stationTempChartEl = document.getElementById("station-temp-chart") as HTMLDivElement;
const stationPrcpChartEl = document.getElementById("station-prcp-chart") as HTMLDivElement;
const stationSummaryTableEl = document.getElementById("station-summary-table") as HTMLTableElement;
const stationMapEl = document.getElementById("station-map") as HTMLDivElement;
const exportCsvBtn = document.getElementById("export-csv-btn") as HTMLButtonElement;
const exportXlsxBtn = document.getElementById("export-xlsx-btn") as HTMLButtonElement;

const tabButtons = Array.from(document.querySelectorAll<HTMLButtonElement>(".tab-btn"));
const tabPanels = Array.from(document.querySelectorAll<HTMLElement>(".tab-panel"));

let allStations: Record<string, StationInfo> = {};
let fallbackCatalog: MeteostatCatalogEntry[] = [];
const selectedRegions = new Set<string>(Object.keys(REGION_COLORS));
let manualSelectedIds: Set<string> | null = null;
let activeTab = "overview";
let runCounter = 0;
let savedRun: SavedRun | null = null;
let activeController: AbortController | null = null;

function todayBangkokIso(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === "year")!.value;
  const m = parts.find((p) => p.type === "month")!.value;
  const d = parts.find((p) => p.type === "day")!.value;
  return `${y}-${m}-${d}`;
}

function formatThaiDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

function addBanner(
  container: HTMLElement,
  kind: "info" | "success" | "warning" | "error",
  message: string,
  technicalDetail?: string,
): void {
  const div = document.createElement("div");
  div.className = `alert alert-${kind}`;
  div.textContent = message;
  if (technicalDetail) {
    const details = document.createElement("details");
    details.style.marginTop = "8px";
    const summary = document.createElement("summary");
    summary.textContent = "รายละเอียดทางเทคนิค";
    summary.style.cursor = "pointer";
    const pre = document.createElement("pre");
    pre.className = "mono";
    pre.style.margin = "6px 0 0";
    pre.style.whiteSpace = "pre-wrap";
    pre.textContent = technicalDetail;
    details.append(summary, pre);
    div.append(details);
  }
  container.append(div);
}

function getStationsInSelectedRegions(): Array<[string, StationInfo]> {
  return Object.entries(allStations)
    .filter(([, info]) => selectedRegions.has(info.region))
    .sort(([, a], [, b]) => a.region.localeCompare(b.region) || a.name.localeCompare(b.name));
}

function getEffectiveStationSelection(): {
  stations: Record<string, StationInfo>;
  isSubset: boolean;
} {
  const inRegions = getStationsInSelectedRegions();
  const inRegionIds = new Set(inRegions.map(([id]) => id));
  if (selectAllCheckbox.checked) {
    return { stations: Object.fromEntries(inRegions), isSubset: false };
  }
  if (manualSelectedIds === null) {
    manualSelectedIds = new Set(inRegionIds);
  } else {
    const prevHadAny = manualSelectedIds.size > 0;
    const intersected = new Set(Array.from(manualSelectedIds).filter((id) => inRegionIds.has(id)));
    // Emptied by a region change rather than explicit user clear: default back to every station in selected regions.
    manualSelectedIds = prevHadAny && intersected.size === 0 ? new Set(inRegionIds) : intersected;
  }
  const chosen = inRegions.filter(([id]) => manualSelectedIds!.has(id));
  return {
    stations: Object.fromEntries(chosen),
    isSubset: inRegions.length > 0 && chosen.length < inRegions.length,
  };
}

function currentQuerySignature(): string {
  const { stations } = getEffectiveStationSelection();
  const ids = Object.keys(stations).sort().join(",");
  return `${ids}|${startDateInput.value}|${endDateInput.value}`;
}

function updateStaleNotice(): void {
  if (!savedRun) {
    staleNotice.hidden = true;
    return;
  }
  staleNotice.hidden = savedRun.signature === currentQuerySignature();
}

function renderStationPicker(): void {
  const inRegions = getStationsInSelectedRegions();
  const { stations } = getEffectiveStationSelection();
  const selectedCount = Object.keys(stations).length;

  manualPicker.hidden = selectAllCheckbox.checked || inRegions.length === 0;
  if (selectedRegions.size === 0) {
    stationCountCaption.textContent = "โปรดเลือกภูมิภาคก่อน เพื่อแสดงรายชื่อสถานีที่เกี่ยวข้อง";
  } else if (selectAllCheckbox.checked) {
    stationCountCaption.textContent = `เลือกทั้งหมด ${inRegions.length.toLocaleString("en-US")} สถานี`;
  } else {
    stationCountCaption.textContent = `เลือกแล้ว ${selectedCount.toLocaleString("en-US")} / ${inRegions.length.toLocaleString("en-US")} สถานี`;
  }

  if (!manualPicker.hidden && manualSelectedIds) {
    // Tags
    stationTagsEl.innerHTML = "";
    for (const [id, info] of inRegions) {
      if (!manualSelectedIds.has(id)) continue;
      const tag = document.createElement("span");
      tag.className = "station-tag";
      const label = document.createElement("span");
      label.textContent = `${info.name} (${id}) · ${info.region}`;
      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.setAttribute("aria-label", `ลบ ${info.name}`);
      removeBtn.textContent = "×";
      removeBtn.addEventListener("click", () => {
        manualSelectedIds!.delete(id);
        renderStationPicker();
      });
      tag.append(label, removeBtn);
      stationTagsEl.append(tag);
    }

    // Filtered list
    const query = stationSearch.value.trim().toLowerCase();
    stationListEl.innerHTML = "";
    for (const [id, info] of inRegions) {
      const fullLabel = `${info.name} (${id}) · ${info.region}`;
      if (query && !fullLabel.toLowerCase().includes(query)) continue;
      const lbl = document.createElement("label");
      lbl.className = "station-option";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = manualSelectedIds.has(id);
      cb.addEventListener("change", () => {
        if (cb.checked) manualSelectedIds!.add(id);
        else manualSelectedIds!.delete(id);
        renderStationPicker();
      });
      const text = document.createElement("span");
      text.textContent = fullLabel;
      lbl.append(cb, text);
      stationListEl.append(lbl);
    }
  }

  if (selectedCount > 0 && startDateInput.value && endDateInput.value) {
    selectionSummary.innerHTML = `พร้อมสืบค้นข้อมูล <strong>${selectedCount.toLocaleString("en-US")}</strong> สถานี จาก <strong>${selectedRegions.size}</strong> ภูมิภาค ในช่วง ${formatThaiDate(startDateInput.value)} – ${formatThaiDate(endDateInput.value)}`;
  } else {
    selectionSummary.textContent = "";
  }
  largeSelectionHint.hidden = selectedCount <= LARGE_SELECTION_HINT;
  updateStaleNotice();
}

function renderRegionCheckboxes(): void {
  regionGrid.innerHTML = "";
  for (const [region, color] of Object.entries(REGION_COLORS)) {
    const lbl = document.createElement("label");
    lbl.className = "region-item";
    const swatch = document.createElement("span");
    swatch.className = "region-swatch";
    swatch.style.backgroundColor = color;
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = selectedRegions.has(region);
    cb.addEventListener("change", () => {
      if (cb.checked) selectedRegions.add(region);
      else selectedRegions.delete(region);
      renderStationPicker();
    });
    const span = document.createElement("span");
    span.textContent = region;
    lbl.append(swatch, cb, span);
    regionGrid.append(lbl);
  }
}

function buildTable(
  tableEl: HTMLTableElement,
  headers: Array<{ label: string; numeric?: boolean }>,
  rows: Array<Array<string>>,
): void {
  tableEl.innerHTML = "";
  const thead = document.createElement("thead");
  const trHead = document.createElement("tr");
  for (const h of headers) {
    const th = document.createElement("th");
    th.textContent = h.label;
    if (h.numeric) th.className = "num";
    trHead.append(th);
  }
  thead.append(trHead);

  const tbody = document.createElement("tbody");
  for (const row of rows) {
    const tr = document.createElement("tr");
    row.forEach((cell, idx) => {
      const td = document.createElement("td");
      td.textContent = cell;
      if (headers[idx]?.numeric) td.className = "num";
      tr.append(td);
    });
    tbody.append(tr);
  }
  tableEl.append(thead, tbody);
}

function fmt(val: number | null | undefined, digits: number): string {
  if (val == null || Number.isNaN(val)) return "—";
  return val.toFixed(digits);
}

async function ensureActiveTabChartsRendered(): Promise<void> {
  if (!savedRun || savedRun.monthly.length === 0) return;
  if (savedRun.renderedTabs.has(activeTab)) return;

  if (activeTab === "overview") {
    savedRun.renderedTabs.add("overview");
    try {
      await renderMonthlyChart(monthlyChartEl, savedRun.monthly);
    } catch (err) {
      monthlyChartEl.innerHTML = "";
      addBanner(
        monthlyChartEl,
        "error",
        "วาดกราฟไม่สำเร็จ ตารางด้านล่างยังใช้งานได้",
        err instanceof Error ? `${err.name}: ${err.message}` : String(err),
      );
    }
  } else if (activeTab === "station") {
    savedRun.renderedTabs.add("station");
    await renderSelectedStationCharts(savedRun);
  } else if (activeTab === "map") {
    savedRun.renderedTabs.add("map");
    if (savedRun.fetchedStations.length > 0) {
      await renderStationMap(stationMapEl, savedRun.fetchedStations);
    } else {
      stationMapEl.innerHTML = "";
      addBanner(stationMapEl, "info", "ไม่มีสถานีที่สืบค้นสำเร็จสำหรับแสดงบนแผนที่");
    }
  }
}

async function renderSelectedStationCharts(run: SavedRun): Promise<void> {
  const filtered = run.stationDaily.filter((pt) => run.selectedChartLabels.has(pt.stationLabel));
  if (filtered.length === 0) {
    stationTempChartEl.innerHTML = "";
    stationPrcpChartEl.innerHTML = "";
    addBanner(stationTempChartEl, "info", "เลือกอย่างน้อย 1 สถานีด้านบนเพื่อแสดงกราฟเปรียบเทียบ");
    return;
  }
  await Promise.all([
    renderStationLineChart(stationTempChartEl, filtered, "temp_mean", "อุณหภูมิเฉลี่ย (°C)"),
    renderStationLineChart(stationPrcpChartEl, filtered, "prcp_sum", "ปริมาณฝน (mm)"),
  ]);
}

function switchTab(tabName: string): void {
  activeTab = tabName;
  for (const btn of tabButtons) {
    const isActive = btn.dataset.tab === tabName;
    btn.classList.toggle("active", isActive);
    btn.setAttribute("aria-selected", String(isActive));
  }
  for (const panel of tabPanels) {
    panel.hidden = panel.dataset.panel !== tabName;
  }
  void ensureActiveTabChartsRendered();
}

for (const btn of tabButtons) {
  btn.addEventListener("click", () => {
    if (btn.dataset.tab) switchTab(btn.dataset.tab);
  });
}

function renderResults(run: SavedRun): void {
  resultsSection.hidden = false;
  updateStaleNotice();
  resultBanners.innerHTML = "";

  const successCount = run.fetchedStations.length;
  const timeoutCount = run.failedStations.filter((x) => x.reason === "timeout").length;
  const emptyCount = run.failedStations.filter((x) => x.reason === "empty").length;
  const exceptionCount = run.failedStations.filter((x) => x.reason === "exception").length;
  const duplicateCount = run.failedStations.filter((x) => x.reason === "duplicate").length;
  const fallbackCount = run.fetchedStations.filter((x) => x.source === "fallback").length;

  addBanner(
    resultBanners,
    "info",
    `สรุปผลการสืบค้นข้อมูลสถานี: สำเร็จ ${successCount}/${run.totalStations} แห่ง | ` +
      `เรียกข้อมูลสำรอง (Fallback) สำเร็จ ${fallbackCount} แห่ง | ` +
      `ไม่มีข้อมูล ${emptyCount} | หมดเวลา (Timeout) ${timeoutCount} | ข้อผิดพลาดอื่น ${exceptionCount}` +
      (duplicateCount ? ` | สถานีสำรองซ้ำ (ไม่นับซ้ำ) ${duplicateCount}` : ""),
  );

  buildTable(
    stationLogTable,
    [
      { label: "รหัสสถานี" },
      { label: "ชื่อสถานี" },
      { label: "สถานะ" },
      { label: "แหล่งที่มา" },
      { label: "รายละเอียดเพิ่มเติม" },
    ],
    run.stationResults.map((r) => [r.wmoId, r.stationName, r.status, r.sourceLabel, r.detail]),
  );

  if (run.monthly.length === 0) {
    addBanner(
      resultBanners,
      "error",
      "ไม่พบข้อมูลสภาพอากาศในช่วงเวลาที่ระบุ หรือล้มเหลวในการเชื่อมต่อกับทุกสถานี",
    );
    resultsBody.hidden = true;
    return;
  }

  resultsBody.hidden = false;

  if (run.oniError) {
    addBanner(
      resultBanners,
      "warning",
      "ดึงข้อมูล ONI จาก NOAA ไม่ได้ในขณะนี้ ผลลัพธ์จึงไม่มีคอลัมน์ ONI ลองใหม่ภายหลัง",
      run.oniError,
    );
  }

  if (successCount < MIN_STATION_THRESHOLD) {
    if (run.selectedStationCount < MIN_STATION_THRESHOLD && run.isSubsetSelection) {
      addBanner(
        resultBanners,
        "info",
        "คุณเลือกวิเคราะห์แบบรายสถานีจำนวนน้อย (1-2 สถานี) ผลลัพธ์จะแสดงลักษณะเฉพาะของสถานีที่เลือก ไม่ใช่ภาพรวมทั้งภูมิภาค",
      );
    } else {
      addBanner(
        resultBanners,
        "warning",
        `สืบค้นข้อมูลได้เพียง ${successCount} สถานี ซึ่งอาจไม่เพียงพอสำหรับเป็นตัวแทนของทั้งภูมิภาค`,
      );
    }
  }

  const incompleteLabels = Object.entries(INDICATOR_LABELS)
    .filter(([col]) => run.monthly.some((r) => (r as unknown as Record<string, unknown>)[col] == null))
    .map(([, label]) => label);

  if (incompleteLabels.length > 0) {
    addBanner(resultBanners, "success", "การประมวลผลและทำความสะอาดข้อมูลเสร็จสมบูรณ์");
    addBanner(
      resultBanners,
      "info",
      `หมายเหตุ: ตัวชี้วัดต่อไปนี้ไม่มีข้อมูลเพียงพอในบางช่วงจึงเว้นว่างไว้: ${incompleteLabels.join(", ")}`,
    );
  } else {
    addBanner(resultBanners, "success", "การประมวลผลข้อมูลเสร็จสมบูรณ์ ข้อมูลทั้งหมดไร้ Missing Values!");
  }

  // Metric cards
  const temps = run.monthly.map((r) => r.temp_mean).filter((v): v is number => v != null);
  const rains = run.monthly.map((r) => r.prcp_sum).filter((v): v is number => v != null);
  const avgTemp = temps.length > 0 ? temps.reduce((a, b) => a + b, 0) / temps.length : null;
  const avgRain = rains.length > 0 ? rains.reduce((a, b) => a + b, 0) / rains.length : null;

  metricStations.textContent = `${successCount}/${run.totalStations}`;
  metricMonths.textContent = run.monthly.length.toLocaleString("en-US");
  metricTemp.textContent = avgTemp != null ? `${avgTemp.toFixed(1)} °C` : "—";
  metricRain.textContent = avgRain != null ? `${avgRain.toFixed(0)} mm` : "—";

  const latestOni = [...run.monthly].reverse().find((r) => r.ONI_Index != null);
  if (latestOni?.ONI_Label) {
    ensoCaption.innerHTML = `สถานะ ENSO ล่าสุด (${latestOni.year_month}): <strong>${latestOni.ONI_Label}</strong>`;
    ensoCaption.hidden = false;
  } else {
    ensoCaption.hidden = true;
  }

  // Monthly table
  const hasOni = run.monthly.some((r) => "ONI_Index" in r);
  const monthlyHeaders = [
    { label: "เดือน" },
    { label: INDICATOR_LABELS.temp_mean, numeric: true },
    { label: INDICATOR_LABELS.tmax_max, numeric: true },
    { label: INDICATOR_LABELS.tmin_min, numeric: true },
    { label: INDICATOR_LABELS.rhum_mean, numeric: true },
    { label: INDICATOR_LABELS.wspd_mean, numeric: true },
    { label: INDICATOR_LABELS.pres_mean, numeric: true },
    { label: INDICATOR_LABELS.prcp_sum, numeric: true },
    { label: INDICATOR_LABELS.rainy_days, numeric: true },
    ...(hasOni ? [{ label: "ดัชนี ONI", numeric: true }, { label: "การจัดประเภท ONI" }] : []),
  ];
  buildTable(
    monthlyTableEl,
    monthlyHeaders,
    run.monthly.map((r) => [
      r.year_month,
      fmt(r.temp_mean, 1),
      fmt(r.tmax_max, 1),
      fmt(r.tmin_min, 1),
      fmt(r.rhum_mean, 0),
      fmt(r.wspd_mean, 1),
      fmt(r.pres_mean, 1),
      fmt(r.prcp_sum, 1),
      r.rainy_days != null ? String(r.rainy_days) : "—",
      ...(hasOni ? [fmt(r.ONI_Index, 2), r.ONI_Label ?? "—"] : []),
    ]),
  );

  // Per-station chart filter + summary table
  const availableLabels = Array.from(new Set(run.stationDaily.map((p) => p.stationLabel))).sort();
  if (availableLabels.length > STATION_CHART_DEFAULT_LIMIT) {
    stationChartFilterBox.hidden = false;
    stationChartCheckboxes.innerHTML = "";
    for (const label of availableLabels) {
      const lbl = document.createElement("label");
      lbl.className = "station-option";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = run.selectedChartLabels.has(label);
      cb.addEventListener("change", () => {
        if (cb.checked) run.selectedChartLabels.add(label);
        else run.selectedChartLabels.delete(label);
        void renderSelectedStationCharts(run);
      });
      const text = document.createElement("span");
      text.textContent = label;
      lbl.append(cb, text);
      stationChartCheckboxes.append(lbl);
    }
  } else {
    stationChartFilterBox.hidden = true;
  }

  buildTable(
    stationSummaryTableEl,
    [
      { label: "สถานี" },
      { label: "ภูมิภาค" },
      { label: "อุณหภูมิเฉลี่ย (°C)", numeric: true },
      { label: "ปริมาณฝนสะสม (mm)", numeric: true },
    ],
    run.stationSummary.map((r) => [
      r.stationLabel,
      r.region,
      fmt(r.tempMean, 1),
      fmt(r.prcpSum, 1),
    ]),
  );

  void ensureActiveTabChartsRendered();
}

function triggerFileDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

exportCsvBtn.addEventListener("click", () => {
  if (!savedRun) return;
  const stem = `thailand_weather_monthly_with_oni_${savedRun.startDate.replace(/-/g, "")}_to_${savedRun.queryEndDate.replace(/-/g, "")}`;
  const csv = toCsv(savedRun.monthly);
  triggerFileDownload(new Blob([csv], { type: "text/csv;charset=utf-8" }), `${stem}.csv`);
});

exportXlsxBtn.addEventListener("click", async () => {
  if (!savedRun) return;
  const stem = `thailand_weather_monthly_with_oni_${savedRun.startDate.replace(/-/g, "")}_to_${savedRun.queryEndDate.replace(/-/g, "")}`;
  exportXlsxBtn.disabled = true;
  try {
    const bytes = await toExcelBytes(savedRun.monthly);
    triggerFileDownload(
      new Blob([bytes as BlobPart], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }),
      `${stem}.xlsx`,
    );
  } finally {
    exportXlsxBtn.disabled = false;
  }
});

selectAllCheckbox.addEventListener("change", renderStationPicker);
stationSearch.addEventListener("input", renderStationPicker);
startDateInput.addEventListener("change", renderStationPicker);
endDateInput.addEventListener("change", renderStationPicker);

stationSelectFilteredBtn.addEventListener("click", () => {
  if (!manualSelectedIds) manualSelectedIds = new Set();
  const query = stationSearch.value.trim().toLowerCase();
  for (const [id, info] of getStationsInSelectedRegions()) {
    const fullLabel = `${info.name} (${id}) · ${info.region}`;
    if (!query || fullLabel.toLowerCase().includes(query)) {
      manualSelectedIds.add(id);
    }
  }
  renderStationPicker();
});

stationClearAllBtn.addEventListener("click", () => {
  manualSelectedIds = new Set();
  renderStationPicker();
});

cancelBtn.addEventListener("click", () => {
  activeController?.abort();
});

runBtn.addEventListener("click", async () => {
  alertsArea.innerHTML = "";

  if (selectedRegions.size === 0) {
    addBanner(alertsArea, "error", "กรุณาเลือกข้อมูลอย่างน้อย 1 ภูมิภาค");
    return;
  }

  const { stations, isSubset } = getEffectiveStationSelection();
  const selectedIds = Object.keys(stations);
  if (selectedIds.length === 0) {
    addBanner(alertsArea, "error", "กรุณาเลือกสถานีอย่างน้อย 1 สถานี");
    return;
  }

  const startDate = startDateInput.value;
  const endDate = endDateInput.value;
  const today = todayBangkokIso();
  if (!startDate || !endDate || startDate > endDate) {
    addBanner(alertsArea, "error", "วันที่เริ่มต้นต้องไม่มากกว่าวันที่สิ้นสุด");
    return;
  }
  if (startDate > today) {
    addBanner(alertsArea, "error", "วันที่เริ่มต้นต้องไม่เป็นวันในอนาคต");
    return;
  }

  let queryEndDate = endDate;
  if (endDate > today) {
    addBanner(alertsArea, "warning", "วันที่สิ้นสุดครอบคลุมวันในอนาคต ระบบจะใช้ข้อมูลถึงวันปัจจุบันแทน");
    queryEndDate = today;
  }

  const signature = currentQuerySignature();
  const controller = new AbortController();
  activeController = controller;
  runBtn.disabled = true;
  cancelBtn.hidden = false;
  progressSection.hidden = false;
  progressFill.style.width = "0%";
  progressTrack.setAttribute("aria-valuenow", "0");
  statusText.textContent = "กำลังเริ่มสืบค้นข้อมูลสถานี...";

  try {
    const outcome = await fetchStationsParallel({
      stations,
      fallbackCatalog,
      startDate,
      endDate: queryEndDate,
      signal: controller.signal,
      onProgress: (completed, total, stationName) => {
        const pct = Math.round((completed / Math.max(total, 1)) * 100);
        progressFill.style.width = `${pct}%`;
        progressTrack.setAttribute("aria-valuenow", String(pct));
        statusText.textContent = `กำลังดำเนินการสืบค้นข้อมูลสถานี: ${stationName} (${completed}/${total})`;
      },
    });

    let monthly: MonthlyWeatherRow[] = [];
    let stationDaily: StationDailyPoint[] = [];
    let stationSummary: StationSummaryRow[] = [];
    let oniError: string | null = null;

    if (outcome.weatherSeries.length > 0) {
      statusText.textContent = "กำลังดำเนินการวิเคราะห์สภาพอากาศและประมวลผลดัชนี ONI...";
      monthly = buildMonthlyWeather(outcome.weatherSeries);
      const builtStation = buildStationDaily(outcome.weatherSeries, stations);
      stationDaily = builtStation.daily;
      stationSummary = builtStation.summary;

      try {
        const oniRes = await fetch("/api/oni", { signal: controller.signal });
        if (!oniRes.ok) {
          throw new Error(`HTTP ${oniRes.status}`);
        }
        const oniRows = (await oniRes.json()) as OniRow[];
        monthly = mergeOniLabels(monthly, oniRows);
      } catch (err) {
        if (controller.signal.aborted) throw err;
        oniError = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      }
    }

    runCounter += 1;
    const allLabels = Array.from(new Set(stationDaily.map((p) => p.stationLabel))).sort();
    savedRun = {
      runId: runCounter,
      signature,
      monthly,
      stationDaily,
      stationSummary,
      fetchedStations: outcome.fetchedStations,
      failedStations: outcome.failedStations,
      stationResults: outcome.stationResults,
      totalStations: selectedIds.length,
      selectedStationCount: selectedIds.length,
      isSubsetSelection: isSubset,
      startDate,
      queryEndDate,
      oniError,
      selectedChartLabels: new Set(allLabels.slice(0, STATION_CHART_DEFAULT_LIMIT)),
      renderedTabs: new Set(),
    };
    renderResults(savedRun);
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      addBanner(alertsArea, "warning", "ยกเลิกการสืบค้นข้อมูลแล้ว");
    } else {
      addBanner(
        alertsArea,
        "error",
        "เตรียมข้อมูลสภาพอากาศไม่สำเร็จ ลองลดจำนวนสถานีหรือช่วงวันที่ แล้วกดประมวลผลอีกครั้ง",
        err instanceof Error ? `${err.name}: ${err.message}` : String(err),
      );
    }
  } finally {
    progressSection.hidden = true;
    runBtn.disabled = false;
    cancelBtn.hidden = true;
    if (activeController === controller) activeController = null;
  }
});

async function init(): Promise<void> {
  const today = todayBangkokIso();
  const fiveYearsAgo = `${Number.parseInt(today.slice(0, 4), 10) - 5}-01-01`;
  startDateInput.value = fiveYearsAgo;
  startDateInput.max = today;
  endDateInput.value = today;

  renderRegionCheckboxes();

  try {
    const res = await fetch("/api/stations");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const payload = (await res.json()) as StationsApiPayload;
    allStations = payload.stations;
    fallbackCatalog = payload.fallbackCatalog;
    const count = Object.keys(allStations).length;
    catalogCaption.textContent =
      `ขั้นตอน: (1) เลือกภูมิภาค → (2) เลือกสถานี → (3) กำหนดช่วงเวลา → ` +
      `(4) กดปุ่มเพื่อเริ่มสืบค้นและทำความสะอาดข้อมูล ` +
      `(ฐานข้อมูลสถานี ${count.toLocaleString("en-US")} แห่ง จาก ${payload.sources.join(" + ")})`;
    renderStationPicker();
  } catch (err) {
    addBanner(
      alertsArea,
      "error",
      "โหลดรายชื่อสถานีไม่สำเร็จ กรุณารีเฟรชหน้าเว็บหรือลองใหม่ภายหลัง",
      err instanceof Error ? `${err.name}: ${err.message}` : String(err),
    );
  }
}

void init();
