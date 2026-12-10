# Thai-Weather

**Live: [thaiweather.thitichotk.com](https://thaiweather.thitichotk.com)** (Thai interface)

Thai-Weather (ระบบรวบรวมและวิเคราะห์ข้อมูลอุตุนิยมวิทยา) collects daily observations from Thai weather
stations (synced from Meteostat and the TMD Station API with a curated local baseline of 131 stations), cleans them,
and charts them by month next to NOAA's **Oceanic Niño Index (ONI)**, so you can see how rain and temperature moved
through El Niño and La Niña years.

![Monthly rain, temperature and ONI for the Central and Eastern regions](assets/screenshot.png)

## What it does

- **Pick regions, then stations.** Six regions, 131+ WMO stations (merged from `stations.json`, live TMD Station API,
  and Meteostat's regional station catalog, edge-cached for 24h), from 1950 to today (Bangkok time). Default is the
  last five years.
- **Fetches in parallel.** Up to 12 stations at a time directly from Meteostat's CDN (`data.meteostat.net`), skipping
  out-of-inventory years. Network errors are retried with back-off. When a station has no data, up to 3 nearby
  Meteostat stations within 50 km are tried in order, the map shows where that data really comes from, and a fallback
  that is already counted is never averaged twice.
- **Cleans without guessing.** Interior gaps of up to 14 calendar days are filled linearly per station; longer gaps stay
  empty. Missing rain stays missing instead of counting as 0 mm. Missing months stay empty rather than being padded, and
  the app tells you which indicators are incomplete.
- **Adds ONI.** NOAA's seasonal ONI values are fetched and cached for 24h by the Worker, then mapped to months and
  labelled by El Niño / La Niña strength.
- **Shows and exports.** Rain, temperature and ONI on one time axis, per-station charts, a station map, and CSV or
  Excel downloads in the browser.

## Run it locally

Needs Node.js 22+ and `pnpm`.

```bash
git clone https://github.com/thitichotk/thai-weather.git
cd thai-weather
pnpm install
pnpm dev            # local Cloudflare Worker + Vite dev server
pnpm test           # unit tests for cleaning, ONI parsing, and fallback rules
pnpm build          # production Cloudflare Workers build
pnpm deploy         # deploy to Cloudflare Workers (requires `cf auth login`)
pnpm sync:meteostat # refresh meteostat_stations.json from Meteostat bulk catalog
```

## How it works

```mermaid
flowchart LR
    A[Regions + stations + dates] --> B["Worker /api/stations<br/>stations.json + TMD + Meteostat (24h cache)"]
    B --> C["Browser parallel fetch<br/>data.meteostat.net + 50 km fallback"]
    C --> D[Per-station cleaning<br/>fill gaps of 14 days or less]
    D --> E[Daily mean across stations<br/>then monthly totals]
    E --> F["Worker /api/oni (24h cache)<br/>Merge NOAA ONI + label"]
    F --> G[Plotly charts, OSM map, CSV / Excel]
```

| Path | Role |
|---|---|
| `index.html`, `src/` | Browser UI, Meteostat fetcher, data cleaning, Plotly charts/map, CSV/Excel export |
| `worker/` | Edge-cached Cloudflare Worker API (`/api/stations`, `/api/oni`) |
| `stations.json` | 131 curated Thai stations keyed by WMO ID (offline fallback and Thai metadata base) |
| `meteostat_stations.json` | Pre-filtered regional Meteostat catalog (197 stations across TH + neighbors) with inventory years |
| `scripts/sync-meteostat.mjs` | Refreshes `meteostat_stations.json` from Meteostat |
| `cloudflare.config.ts` | Cloudflare Workers + Static Assets + custom domain config |
| `tests/` | Vitest checks for gap-filling, rain rules, ONI parsing, and fallback deduplication |

Built with TypeScript, Vite, Plotly.js 3, `write-excel-file`, and Cloudflare Workers + Static Assets.

### Monthly output columns

| Field | Meaning | Unit |
|---|---|---|
| `year_month` | Year and month | `YYYY-MM` |
| `temp_mean` | Mean temperature | °C |
| `tmax_max` | Highest daily maximum in the month, after averaging across the selected stations | °C |
| `tmin_min` | Lowest daily minimum in the month, after averaging across the selected stations | °C |
| `rhum_mean` | Mean relative humidity | % |
| `wspd_mean` | Mean wind speed | km/h |
| `pres_mean` | Mean sea-level pressure | hPa |
| `prcp_sum` | Monthly rain: the daily mean of stations that reported, summed over the month | mm |
| `rainy_days` | Days with more than 0.5 mm | days |
| `ONI_Index` | NOAA ONI for the month | |
| `ONI_Label` | El Niño / La Niña strength | |

### ONI labels

| ONI | Label |
|---|---|
| 2.0 or more | El Niño, very strong |
| 1.5 to 1.9 | El Niño, strong |
| 1.0 to 1.4 | El Niño, moderate |
| 0.5 to 0.9 | El Niño, weak |
| -0.4 to 0.4 | Neutral |
| -0.9 to -0.5 | La Niña, weak |
| -1.4 to -1.0 | La Niña, moderate |
| -1.9 to -1.5 | La Niña, strong |
| -2.0 or less | La Niña, very strong |

## Credits and licence

- **Weather:** [Meteostat](https://dev.meteostat.net/) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)),
  which publishes observations from Thai Meteorological Department stations among others.
- **ONI:** [NOAA Climate Prediction Center](https://www.cpc.ncep.noaa.gov/products/analysis_monitoring/enso/oni/v6/) (ERSSTv6).

[MIT](LICENSE) © 2026 Thitichot K.

An independent project, not an official website of any government agency, and not affiliated with the Thai
Meteorological Department, NOAA or the Bank of Thailand. The TMD and NOAA logos only credit where the data comes from,
and the styling follows the Bank of Thailand's design system.
