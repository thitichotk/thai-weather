import sys
from pathlib import Path
from unittest.mock import patch

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from weather_fetcher import (  # noqa: E402
    REGION_COLORS,
    _parse_oni_html,
    fetch_stations_parallel,
    iso_province_to_region,
    load_local_stations,
    merge_station_catalogs,
)


def test_local_stations_json_is_valid_and_within_thailand():
    stations = load_local_stations()
    assert len(stations) >= 131
    assert "48477" in stations  # Sattahip added from TMD/Meteostat
    assert stations["48401"]["region"] == "ภาคกลาง"  # Tak Fa in Nakhon Sawan
    assert stations["48429"]["name"] == "สถานีอุตุนิยมวิทยาสนามบินสุวรรณภูมิ"
    for wmo_id, info in stations.items():
        assert wmo_id.isdigit()
        assert info["region"] in REGION_COLORS
        assert 5.0 <= info["lat"] <= 21.0
        assert 97.0 <= info["lon"] <= 106.0


def test_iso_province_to_region_maps_all_six_regions():
    assert iso_province_to_region("50") == "ภาคเหนือ"
    assert iso_province_to_region("40") == "ภาคตะวันออกเฉียงเหนือ"
    assert iso_province_to_region("63") == "ภาคตะวันตก"
    assert iso_province_to_region("20") == "ภาคตะวันออก"
    assert iso_province_to_region("10") == "ภาคกลาง"
    assert iso_province_to_region("83") == "ภาคใต้"
    assert iso_province_to_region(None) is None


def test_merge_station_catalogs_preserves_local_thai_metadata_and_adds_new_live_stations():
    local = {
        "48455": {"name": "กรุงเทพฯ (ท้องถิ่น)", "address": "คลองเตย", "lat": 13.7245, "lon": 100.5633, "region": "ภาคกลาง"}
    }
    tmd = {
        "48455": {"name": "สถานีอุตุนิยมวิทยากรุงเทพมหานคร", "address": "กรุงเทพมหานคร", "lat": 13.72, "lon": 100.56, "region": "ภาคกลาง"},
        "48999": {"name": "สถานีอุตุนิยมวิทยาใหม่", "address": "จ.ชลบุรี", "lat": 13.3, "lon": 100.9, "region": "ภาคตะวันออก"},
    }
    ms_stations = {
        "48455": {"name": "Bangkok", "address": "ประเทศไทย", "lat": 13.73, "lon": 100.57, "region": "ภาคกลาง"},
        "48998": {"name": "New Meteostat Station", "address": "ประเทศไทย", "lat": 18.8, "lon": 99.0, "region": "ภาคเหนือ"},
    }
    merged = merge_station_catalogs(local, tmd, ms_stations)
    assert merged["48455"]["name"] == "กรุงเทพฯ (ท้องถิ่น)"
    assert merged["48455"]["in_meteostat"] is True
    assert "48999" in merged and merged["48999"]["in_meteostat"] is False
    assert "48998" in merged and merged["48998"]["region"] == "ภาคเหนือ"


def test_parse_oni_html_handles_repeated_headers_whitespace_and_footnote_rows():
    html = """
    <table>
      <tr><th>Year</th><th>DJF</th><th>JFM</th><th>FMA</th></tr>
      <tr><td>2024</td><td> 1.8 </td><td>1.5</td><td>-99.9</td></tr>
      <tr><td>Year</td><td>DJF</td><td>JFM</td><td>FMA</td></tr>
      <tr><td>2025</td><td>-0.6</td><td>*</td><td></td></tr>
      <tr><td>Note:</td><td>ERSSTv6</td><td></td><td></td></tr>
    </table>
    """
    df = _parse_oni_html(html)
    assert list(df["year_month"]) == ["2024-01", "2024-02", "2025-01"]
    assert list(df["ONI_Index"]) == [1.8, 1.5, -0.6]


def test_fetch_stations_parallel_handles_empty_and_deduplicates_fallback():
    class DummyUI:
        def text(self, _):
            pass

        def progress(self, _):
            pass

    assert fetch_stations_parallel({}, None, None, DummyUI(), DummyUI()) == ([], [], [], [])

    stations = {
        "48455": {"name": "Bangkok", "address": "BKK", "lat": 13.7, "lon": 100.5, "region": "ภาคกลาง"},
        "48454": {"name": "Port", "address": "BKK", "lat": 13.7, "lon": 100.5, "region": "ภาคกลาง"},
    }
    sample_df = pd.DataFrame({"temp": [30.0]}, index=pd.DatetimeIndex(["2025-01-01"], name="time"))

    def fake_fetch(wmo_id, info, start, end):
        if wmo_id == "48455":
            return {
                "ok": True,
                "weather_df": sample_df.assign(wmo_id=wmo_id),
                "source_id": "48455",
                "fetched_station": {"ชื่อสถานี": info["name"], "source": "wmo"},
                "station_result": {"รหัสสถานี": wmo_id, "ชื่อสถานี": info["name"], "สถานะ": "สำเร็จ"},
            }
        # 48454 falls back to 48455 — must be marked duplicate so 48455 isn't averaged twice.
        return {
            "ok": True,
            "weather_df": sample_df.assign(wmo_id=wmo_id),
            "source_id": "48455",
            "fetched_station": {"ชื่อสถานี": info["name"], "source": "fallback"},
            "station_result": {"รหัสสถานี": wmo_id, "ชื่อสถานี": info["name"], "สถานะ": "สำเร็จ"},
        }

    with patch("weather_fetcher.fetch_station_with_retry", side_effect=fake_fetch):
        weather_dfs, fetched, failed, _ = fetch_stations_parallel(stations, None, None, DummyUI(), DummyUI())

    assert len(weather_dfs) == 1
    assert len(fetched) == 1
    assert len(failed) == 1 and failed[0]["reason"] == "duplicate"
