from __future__ import annotations

import io
import json
import os
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any, Dict, List, Tuple

import meteostat as ms
import pandas as pd
import requests
import streamlit as st

try:
    from streamlit.runtime.scriptrunner import add_script_run_ctx, get_script_run_ctx
except ImportError:  # pragma: no cover - fallback for older Streamlit internals
    add_script_run_ctx = None
    get_script_run_ctx = None

REQUEST_TIMEOUT_SECONDS = 30
STATION_API_TIMEOUT_SECONDS = 10
MAX_RETRIES = 3
BASE_BACKOFF_SECONDS = 1.0
MAX_PARALLEL_WORKERS = 12
FALLBACK_CANDIDATE_LIMIT = 3
USER_AGENT = "Thai-Weather/1.0 (+https://github.com/thitichotk/thai-weather)"
ONI_SOURCE_URL = "https://www.cpc.ncep.noaa.gov/products/analysis_monitoring/enso/oni/v6/"
TMD_STATION_API_URL = "https://data.tmd.go.th/api/Station/v1/"

# Anchor the station master file to this module's directory so the app works
# regardless of the current working directory it is launched from.
STATIONS_FILE = Path(__file__).resolve().parent / "stations.json"

# Bank of Thailand-harmonized categorical palette. Validated with the dataviz
# skill (Machado-2009 CVD, --pairs all on a white surface): worst pair ΔE 12.3,
# above the ≥12 target. Colour is a secondary cue here — the map/legend/hover
# also carry the region name.
REGION_COLORS = {
    "ภาคเหนือ": "#1f7fd6",              # blue-500
    "ภาคตะวันออกเฉียงเหนือ": "#a97c1f",  # gold-600
    "ภาคตะวันตก": "#2a7d4f",            # green-600
    "ภาคกลาง": "#c0342a",              # red-600
    "ภาคตะวันออก": "#4a3aa7",           # violet
    "ภาคใต้": "#1a9e8f",               # teal
}

# 6-region mapping (Royal Society / NRCT) for Thai province names from TMD API.
PROVINCE_TO_REGION = {
    # ภาคเหนือ (9)
    "เชียงใหม่": "ภาคเหนือ", "เชียงราย": "ภาคเหนือ", "ลำปาง": "ภาคเหนือ",
    "ลำพูน": "ภาคเหนือ", "แม่ฮ่องสอน": "ภาคเหนือ", "น่าน": "ภาคเหนือ",
    "พะเยา": "ภาคเหนือ", "แพร่": "ภาคเหนือ", "อุตรดิตถ์": "ภาคเหนือ",
    # ภาคตะวันออกเฉียงเหนือ (20)
    "กาฬสินธุ์": "ภาคตะวันออกเฉียงเหนือ", "ขอนแก่น": "ภาคตะวันออกเฉียงเหนือ",
    "ชัยภูมิ": "ภาคตะวันออกเฉียงเหนือ", "นครพนม": "ภาคตะวันออกเฉียงเหนือ",
    "นครราชสีมา": "ภาคตะวันออกเฉียงเหนือ", "บึงกาฬ": "ภาคตะวันออกเฉียงเหนือ",
    "บุรีรัมย์": "ภาคตะวันออกเฉียงเหนือ", "มหาสารคาม": "ภาคตะวันออกเฉียงเหนือ",
    "มุกดาหาร": "ภาคตะวันออกเฉียงเหนือ", "ยโสธร": "ภาคตะวันออกเฉียงเหนือ",
    "ร้อยเอ็ด": "ภาคตะวันออกเฉียงเหนือ", "เลย": "ภาคตะวันออกเฉียงเหนือ",
    "ศรีสะเกษ": "ภาคตะวันออกเฉียงเหนือ", "สกลนคร": "ภาคตะวันออกเฉียงเหนือ",
    "สุรินทร์": "ภาคตะวันออกเฉียงเหนือ", "หนองคาย": "ภาคตะวันออกเฉียงเหนือ",
    "หนองบัวลำภู": "ภาคตะวันออกเฉียงเหนือ", "อำนาจเจริญ": "ภาคตะวันออกเฉียงเหนือ",
    "อุดรธานี": "ภาคตะวันออกเฉียงเหนือ", "อุบลราชธานี": "ภาคตะวันออกเฉียงเหนือ",
    # ภาคตะวันตก (5)
    "ตาก": "ภาคตะวันตก", "กาญจนบุรี": "ภาคตะวันตก", "ราชบุรี": "ภาคตะวันตก",
    "เพชรบุรี": "ภาคตะวันตก", "ประจวบคีรีขันธ์": "ภาคตะวันตก",
    # ภาคตะวันออก (7)
    "ชลบุรี": "ภาคตะวันออก", "ระยอง": "ภาคตะวันออก", "จันทบุรี": "ภาคตะวันออก",
    "ตราด": "ภาคตะวันออก", "ฉะเชิงเทรา": "ภาคตะวันออก", "ปราจีนบุรี": "ภาคตะวันออก",
    "สระแก้ว": "ภาคตะวันออก",
    # ภาคกลาง (22)
    "กรุงเทพมหานคร": "ภาคกลาง", "สมุทรปราการ": "ภาคกลาง", "นนทบุรี": "ภาคกลาง",
    "ปทุมธานี": "ภาคกลาง", "พระนครศรีอยุธยา": "ภาคกลาง", "อ่างทอง": "ภาคกลาง",
    "ลพบุรี": "ภาคกลาง", "สิงห์บุรี": "ภาคกลาง", "ชัยนาท": "ภาคกลาง",
    "สระบุรี": "ภาคกลาง", "นครนายก": "ภาคกลาง", "นครสวรรค์": "ภาคกลาง",
    "อุทัยธานี": "ภาคกลาง", "กำแพงเพชร": "ภาคกลาง", "สุโขทัย": "ภาคกลาง",
    "พิษณุโลก": "ภาคกลาง", "พิจิตร": "ภาคกลาง", "เพชรบูรณ์": "ภาคกลาง",
    "สุพรรณบุรี": "ภาคกลาง", "นครปฐม": "ภาคกลาง", "สมุทรสาคร": "ภาคกลาง",
    "สมุทรสงคราม": "ภาคกลาง",
    # ภาคใต้ (14)
    "ชุมพร": "ภาคใต้", "สุราษฎร์ธานี": "ภาคใต้", "นครศรีธรรมราช": "ภาคใต้",
    "พัทลุง": "ภาคใต้", "สงขลา": "ภาคใต้", "ปัตตานี": "ภาคใต้",
    "ยะลา": "ภาคใต้", "นราธิวาส": "ภาคใต้", "ระนอง": "ภาคใต้",
    "พังงา": "ภาคใต้", "ภูเก็ต": "ภาคใต้", "กระบี่": "ภาคใต้",
    "ตรัง": "ภาคใต้", "สตูล": "ภาคใต้",
}


def iso_province_to_region(code: Any) -> str | None:
    """Map ISO 3166-2:TH 2-digit province codes used by Meteostat stations.db to the 6 Thai regions."""
    if code is None or pd.isna(code):
        return None
    raw = str(code).strip().removeprefix("TH-")
    if not raw.isdigit():
        return None
    num = int(raw)
    if 50 <= num <= 58:
        return "ภาคเหนือ"
    if 30 <= num <= 49:
        return "ภาคตะวันออกเฉียงเหนือ"
    if num in {63, 70, 71, 76, 77}:
        return "ภาคตะวันตก"
    if num in {20, 21, 22, 23, 24, 25, 27}:
        return "ภาคตะวันออก"
    if 80 <= num <= 96:
        return "ภาคใต้"
    if 10 <= num <= 19 or num in {26, 60, 61, 62, 64, 65, 66, 67, 72, 73, 74, 75}:
        return "ภาคกลาง"
    return None


def load_local_stations(stations_file: Path = STATIONS_FILE) -> Dict[str, Dict[str, Any]]:
    if not stations_file.exists():
        raise FileNotFoundError("ไม่พบไฟล์ stations.json กรุณาแปลงไฟล์สถานีเป็น JSON ก่อนใช้งาน")

    with open(stations_file, "r", encoding="utf-8") as f:
        stations = json.load(f)

    if not isinstance(stations, dict):
        raise ValueError("โครงสร้างไฟล์ stations.json ไม่ถูกต้อง")

    cleaned_stations: Dict[str, Dict[str, Any]] = {}
    for station_id, payload in stations.items():
        if not isinstance(payload, dict):
            continue

        required_keys = {"name", "address", "lat", "lon", "region"}
        if not required_keys.issubset(payload.keys()):
            continue

        try:
            cleaned_stations[str(station_id).strip()] = {
                "name": str(payload["name"]).strip(),
                "address": str(payload["address"]).strip(),
                "lat": float(payload["lat"]),
                "lon": float(payload["lon"]),
                "region": str(payload["region"]).strip(),
            }
        except (TypeError, ValueError):
            continue

    if not cleaned_stations:
        raise ValueError("ไฟล์ stations.json ไม่มีข้อมูลสถานีที่ใช้งานได้")

    return cleaned_stations


def fetch_tmd_stations() -> Dict[str, Dict[str, Any]]:
    """Best-effort fetch of official WMO stations from TMD's Station/v1 API."""
    # shortcut: defaults to TMD's public demo credentials; set TMD_API_UID/TMD_API_UKEY if rate-limited.
    uid = os.environ.get("TMD_API_UID", "demo")
    ukey = os.environ.get("TMD_API_UKEY", "demokey")
    response = requests.get(
        TMD_STATION_API_URL,
        params={"uid": uid, "ukey": ukey, "format": "json"},
        headers={"User-Agent": USER_AGENT},
        timeout=STATION_API_TIMEOUT_SECONDS,
    )
    response.raise_for_status()
    payload = response.json()
    raw_list = payload.get("Station") if isinstance(payload, dict) else None
    if not isinstance(raw_list, list):
        return {}

    stations: Dict[str, Dict[str, Any]] = {}
    for item in raw_list:
        if not isinstance(item, dict):
            continue
        wmo_raw = item.get("WmoCode")
        name_raw = item.get("StationNameThai")
        province_raw = item.get("Province")
        if not (isinstance(wmo_raw, str) and isinstance(name_raw, str) and isinstance(province_raw, str)):
            continue
        wmo_id = wmo_raw.strip()
        name = name_raw.strip()
        province = province_raw.strip()
        region = PROVINCE_TO_REGION.get(province)
        if not (wmo_id.isdigit() and name and region):
            continue
        try:
            lat = float(item["Latitude"])
            lon = float(item["Longitude"])
        except (KeyError, TypeError, ValueError):
            continue

        display_name = name if name.startswith("สถานี") or name.startswith("ศูนย์") else f"สถานีอุตุนิยมวิทยา{name}"
        address = province if province == "กรุงเทพมหานคร" else f"จ.{province}"
        stations[wmo_id] = {
            "name": display_name,
            "address": address,
            "lat": lat,
            "lon": lon,
            "region": region,
        }
    return stations


def fetch_meteostat_th_stations() -> Dict[str, Dict[str, Any]]:
    """Query Meteostat's stations.db for Thailand WMO stations."""
    df = ms.stations.query(
        """
        SELECT s.id, n.name, s.region, s.latitude, s.longitude, i.value AS wmo
        FROM stations s
        LEFT JOIN names n ON s.id = n.station AND n.language = 'en'
        INNER JOIN identifiers i ON s.id = i.station AND i.key = 'wmo'
        WHERE s.country = 'TH';
        """
    )
    if df is None or df.empty:
        return {}

    stations: Dict[str, Dict[str, Any]] = {}
    for _, row in df.iterrows():
        wmo_id = str(row.get("wmo") or "").strip()
        if not wmo_id.isdigit():
            continue
        region = iso_province_to_region(row.get("region"))
        try:
            lat = float(row["latitude"])
            lon = float(row["longitude"])
        except (KeyError, TypeError, ValueError):
            continue
        name = str(row.get("name") or f"Station {wmo_id}").strip()
        stations[wmo_id] = {
            "name": name,
            "address": "ประเทศไทย",
            "lat": lat,
            "lon": lon,
            "region": region or "ภาคกลาง",
        }
    return stations


def merge_station_catalogs(
    local_stations: Dict[str, Dict[str, Any]],
    tmd_stations: Dict[str, Dict[str, Any]] | None = None,
    meteostat_stations: Dict[str, Dict[str, Any]] | None = None,
) -> Dict[str, Dict[str, Any]]:
    """Merge local curated Thai stations with live TMD and Meteostat WMO catalogs.

    Local entries take precedence for Thai names, addresses, and high-precision GPS;
    live sources contribute any newly discovered WMO stations automatically.
    """
    merged: Dict[str, Dict[str, Any]] = {sid: dict(info) for sid, info in local_stations.items()}
    tmd_map = tmd_stations or {}
    ms_map = meteostat_stations or {}

    for wmo_id, info in tmd_map.items():
        if wmo_id not in merged:
            merged[wmo_id] = dict(info)

    for wmo_id, info in ms_map.items():
        if wmo_id not in merged:
            merged[wmo_id] = dict(info)

    if ms_map:
        for wmo_id, info in merged.items():
            info["in_meteostat"] = wmo_id in ms_map

    return merged


@st.cache_data(ttl=86400, show_spinner=False)
def load_stations_with_meta() -> Tuple[Dict[str, Dict[str, Any]], List[str]]:
    local = load_local_stations()
    sources = ["stations.json"]

    tmd_stations: Dict[str, Dict[str, Any]] = {}
    try:
        tmd_stations = fetch_tmd_stations()
        if tmd_stations:
            sources.append("TMD API")
    except Exception:
        tmd_stations = {}

    meteostat_stations: Dict[str, Dict[str, Any]] = {}
    try:
        meteostat_stations = fetch_meteostat_th_stations()
        if meteostat_stations:
            sources.append("Meteostat")
    except Exception:
        meteostat_stations = {}

    return merge_station_catalogs(local, tmd_stations, meteostat_stations), sources


def load_stations() -> Dict[str, Dict[str, Any]]:
    stations, _ = load_stations_with_meta()
    return stations


class EmptyStationData(Exception):
    """Meteostat had no rows for the station and range."""


# Raising on empty keeps empty answers out of the cache, so a later run asks Meteostat again.
@st.cache_data(ttl=86400, max_entries=1024, show_spinner=False)
def fetch_daily_dataframe(station_id: str, start, end) -> pd.DataFrame:
    df = ms.daily(station_id, start, end).fetch()
    if df is None or df.empty:
        raise EmptyStationData(station_id)
    return df


@st.cache_data(ttl=86400, max_entries=1024, show_spinner=False)
def find_fallback_stations(station_id: str, lat: float, lon: float, limit: int = FALLBACK_CANDIDATE_LIMIT) -> List[Dict[str, Any]]:
    """Up to `limit` nearest Meteostat stations within 50 km, excluding `station_id`."""
    nearby = ms.stations.nearby(ms.Point(lat, lon), limit=limit + 2)
    candidates: List[Dict[str, Any]] = []
    if nearby is None or nearby.empty:
        return candidates
    for nearby_id, row in nearby.iterrows():
        if str(nearby_id) != station_id:
            candidates.append(
                {
                    "id": str(nearby_id),
                    "name": str(row["name"]),
                    "lat": float(row["latitude"]),
                    "lon": float(row["longitude"]),
                }
            )
            if len(candidates) >= limit:
                break
    return candidates


def find_fallback_station(station_id: str, lat: float, lon: float):
    candidates = find_fallback_stations(station_id, lat, lon, limit=1)
    return candidates[0] if candidates else None


def _parse_oni_html(html: str) -> pd.DataFrame:
    dfs = pd.read_html(io.StringIO(html))
    if not dfs:
        raise ValueError("ไม่พบตารางข้อมูล ONI จากแหล่งข้อมูล NOAA")

    df_oni_raw = None
    for table in dfs:
        columns = [str(c).strip() for c in table.columns]
        if "Year" in columns or (not table.empty and str(table.iloc[0, 0]).strip() == "Year"):
            df_oni_raw = table.copy()
            break

    if df_oni_raw is None:
        raise ValueError("ไม่พบตาราง ONI ที่มีคอลัมน์ Year")

    if str(df_oni_raw.iloc[0, 0]).strip() == "Year":
        df_oni_raw.columns = [str(c).strip() for c in df_oni_raw.iloc[0]]
        df_oni_raw = df_oni_raw[1:].copy()
    else:
        df_oni_raw.columns = [str(c).strip() for c in df_oni_raw.columns]

    df_oni_raw = df_oni_raw[df_oni_raw["Year"].astype(str).str.strip() != "Year"].copy()

    season_to_month = {
        "DJF": 1,
        "JFM": 2,
        "FMA": 3,
        "MAM": 4,
        "AMJ": 5,
        "MJJ": 6,
        "JJA": 7,
        "JAS": 8,
        "ASO": 9,
        "SON": 10,
        "OND": 11,
        "NDJ": 12,
    }

    df_oni = df_oni_raw.melt(id_vars=["Year"], var_name="Season", value_name="ONI_Index")
    df_oni["Season"] = df_oni["Season"].astype(str).str.strip()
    df_oni["Month"] = df_oni["Season"].map(season_to_month)
    df_oni["Year"] = pd.to_numeric(df_oni["Year"].astype(str).str.strip(), errors="coerce")
    df_oni["ONI_Index"] = pd.to_numeric(df_oni["ONI_Index"].astype(str).str.strip(), errors="coerce")
    df_oni = df_oni.dropna(subset=["Year", "Month", "ONI_Index"])
    df_oni = df_oni[df_oni["ONI_Index"].abs() < 10.0]

    if df_oni.empty:
        raise ValueError("ตาราง ONI ว่างหลังจากทำความสะอาดข้อมูล")

    df_oni["year_month"] = [
        f"{int(year)}-{int(month):02d}"
        for year, month in zip(df_oni["Year"], df_oni["Month"])
    ]
    return df_oni[["year_month", "ONI_Index"]].sort_values("year_month").reset_index(drop=True)


@st.cache_data(ttl=86400, show_spinner=False)
def fetch_oni_data() -> pd.DataFrame:
    last_error: Exception | None = None
    for attempt in range(1, MAX_RETRIES + 1):
        try:
            response = requests.get(
                ONI_SOURCE_URL,
                headers={"User-Agent": USER_AGENT},
                timeout=REQUEST_TIMEOUT_SECONDS,
            )
            response.raise_for_status()
            return _parse_oni_html(response.text)
        except Exception as exc:
            last_error = exc
            if attempt < MAX_RETRIES:
                time.sleep(BASE_BACKOFF_SECONDS * (2 ** (attempt - 1)))
    raise last_error  # type: ignore[misc]


def _fetch_with_retry(station_id: str, start_date, query_end_date, logs: list, label: str):
    """Returns (dataframe or None, reason). Network errors are retried; an empty answer is final."""
    for attempt in range(1, MAX_RETRIES + 1):
        try:
            return fetch_daily_dataframe(station_id, start_date, query_end_date), "success"
        except EmptyStationData:
            logs.append(f"{label} {station_id}: empty")
            return None, "empty"
        except Exception as e:
            logs.append(f"{label} {station_id} attempt {attempt}: {type(e).__name__}: {e}")
        if attempt < MAX_RETRIES:
            time.sleep(BASE_BACKOFF_SECONDS * (2 ** (attempt - 1)))
    return None, "exception"


def fetch_station_with_retry(wmo_id: str, info: Dict[str, Any], start_date, query_end_date) -> Dict[str, Any]:
    logs: list = []
    station_df, station_reason = _fetch_with_retry(wmo_id, start_date, query_end_date, logs, "WMO")
    source = {"id": wmo_id, "name": info["name"], "lat": info["lat"], "lon": info["lon"]}
    station_source = "wmo"

    if station_df is None:
        try:
            fallbacks = find_fallback_stations(wmo_id, info["lat"], info["lon"])
        except Exception as e:
            fallbacks = []
            logs.append(f"Fallback lookup failed: {type(e).__name__}: {e}")
        if not fallbacks:
            logs.append("Fallback lookup: no other station within 50 km")
        else:
            for candidate in fallbacks:
                station_df, station_reason = _fetch_with_retry(
                    candidate["id"], start_date, query_end_date, logs, "Fallback"
                )
                if station_df is not None:
                    source, station_source = candidate, "fallback"
                    break

    if station_df is not None:
        station_df = station_df.copy()
        station_df["wmo_id"] = wmo_id
        station_df["source_id"] = source["id"]
        station_df["source"] = station_source

        if station_source == "wmo":
            thai_source = "สถานีหลัก"
            thai_detail = "ดึงข้อมูลจากสถานีหลักสำเร็จ"
        else:
            thai_source = "สถานีใกล้เคียง (Fallback)"
            thai_detail = f"สถานีหลักไม่มีข้อมูล จึงใช้ข้อมูลจาก {source['name']} ({source['id']}) แทน"

        return {
            "ok": True,
            "weather_df": station_df,
            "source_id": source["id"],
            "fetched_station": {
                "ชื่อสถานี": info["name"],
                "ที่อยู่": info["address"],
                "ภูมิภาค": info["region"],
                # The map shows where the data really comes from.
                "ละติจูด": source["lat"],
                "ลองจิจูด": source["lon"],
                "รหัสสถานี (WMO)": wmo_id if station_source == "wmo" else f"{wmo_id} → {source['id']}",
                "แหล่งข้อมูล": thai_source,
                "source": station_source,
            },
            "station_result": {
                "รหัสสถานี": wmo_id,
                "ชื่อสถานี": info["name"],
                "สถานะ": "สำเร็จ",
                "แหล่งที่มา": thai_source,
                "รายละเอียดเพิ่มเติม": thai_detail,
            },
        }

    detail = "; ".join(logs[-3:]) if logs else "no detail"
    if "timeout" in detail.lower():
        final_reason, thai_detail = "timeout", "เชื่อมต่อเกินเวลาที่กำหนด (Timeout)"
    elif station_reason == "empty":
        final_reason, thai_detail = "empty", "ช่วงเวลาดังกล่าวไม่มีข้อมูลในฐานข้อมูล"
    else:
        final_reason, thai_detail = "exception", "เกิดความผิดพลาดในการเชื่อมต่อ API"

    return {
        "ok": False,
        "failed_station": {"wmo_id": wmo_id, "name": info["name"], "reason": final_reason, "detail": detail},
        "station_result": {
            "รหัสสถานี": wmo_id,
            "ชื่อสถานี": info["name"],
            "สถานะ": "ล้มเหลว",
            "แหล่งที่มา": "-",
            "รายละเอียดเพิ่มเติม": thai_detail,
        },
    }


def fetch_stations_parallel(wmo_stations, start_date, query_end_date, progress_bar, status_text):
    all_weather_data = []
    fetched_stations = []
    failed_stations = []
    station_results = []
    results = []

    station_items = list(wmo_stations.items())
    total_stations = len(station_items)
    if total_stations == 0:
        return all_weather_data, fetched_stations, failed_stations, station_results

    max_workers = min(MAX_PARALLEL_WORKERS, total_stations)
    script_ctx = get_script_run_ctx() if get_script_run_ctx else None

    def _run_with_ctx(wmo_id, info):
        if script_ctx is not None and add_script_run_ctx is not None:
            add_script_run_ctx(threading.current_thread(), script_ctx)
        return fetch_station_with_retry(wmo_id, info, start_date, query_end_date)

    with ThreadPoolExecutor(max_workers=max_workers) as executor:
        future_to_station = {
            executor.submit(_run_with_ctx, wmo_id, info): (wmo_id, info)
            for wmo_id, info in station_items
        }

        completed = 0
        for future in as_completed(future_to_station):
            wmo_id, info = future_to_station[future]
            completed += 1
            status_text.text(f"กำลังดำเนินการสืบค้นข้อมูลสถานี: {info['name']} ({completed}/{total_stations})")

            try:
                result = future.result()
            except Exception as e:
                result = {
                    "ok": False,
                    "failed_station": {
                        "wmo_id": wmo_id,
                        "name": info["name"],
                        "reason": "exception",
                        "detail": f"Unhandled error: {type(e).__name__}: {str(e)}",
                    },
                    "station_result": {
                        "รหัสสถานี": wmo_id,
                        "ชื่อสถานี": info["name"],
                        "สถานะ": "ล้มเหลว",
                        "แหล่งที่มา": "-",
                        "รายละเอียดเพิ่มเติม": "เกิดความผิดพลาดในการเชื่อมต่อ API",
                    },
                }

            results.append(result)
            progress_bar.progress(completed / total_stations)

    # Primary stations first, so a station's own data wins over another station's fallback copy of it.
    results.sort(key=lambda r: not (r["ok"] and r["fetched_station"]["source"] == "wmo"))
    used_sources = set()
    for result in results:
        if result["ok"] and result["source_id"] in used_sources:
            result = {
                "ok": False,
                "failed_station": {
                    "wmo_id": result["station_result"]["รหัสสถานี"],
                    "name": result["station_result"]["ชื่อสถานี"],
                    "reason": "duplicate",
                    "detail": f"fallback {result['source_id']} already counted",
                },
                "station_result": {
                    **result["station_result"],
                    "สถานะ": "ไม่นับซ้ำ",
                    "รายละเอียดเพิ่มเติม": f"สถานีสำรอง {result['source_id']} ถูกนับแล้ว จึงไม่นำมาเฉลี่ยซ้ำ",
                },
            }
        if result["ok"]:
            used_sources.add(result["source_id"])
            all_weather_data.append(result["weather_df"])
            fetched_stations.append(result["fetched_station"])
        else:
            failed_stations.append(result["failed_station"])
        station_results.append(result["station_result"])

    return all_weather_data, fetched_stations, failed_stations, station_results
