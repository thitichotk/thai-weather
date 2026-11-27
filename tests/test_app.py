import sys
from pathlib import Path
from unittest.mock import patch

import pandas as pd
from streamlit.testing.v1 import AppTest

REPO_DIR = Path(__file__).resolve().parents[1]
APP_PATH = REPO_DIR / "app.py"
sys.path.insert(0, str(REPO_DIR))

SAMPLE_STATIONS = {
    "48455": {
        "name": "สถานีอุตุนิยมวิทยากรุงเทพฯ",
        "address": "เขตคลองเตย กรุงเทพมหานคร",
        "lat": 13.7245,
        "lon": 100.5633,
        "region": "ภาคกลาง",
    }
}


def test_app_renders_and_persists_results_across_rerun():
    sample_df = pd.DataFrame(
        {"temp": [28.0, 29.0], "tmax": [33.0, 34.0], "tmin": [24.0, 25.0], "prcp": [5.0, 0.0], "wmo_id": "48455"},
        index=pd.DatetimeIndex(["2025-01-01", "2025-01-02"], name="time"),
    )
    fetched = [
        {
            "ชื่อสถานี": "สถานีอุตุนิยมวิทยากรุงเทพฯ",
            "ที่อยู่": "เขตคลองเตย กรุงเทพมหานคร",
            "ภูมิภาค": "ภาคกลาง",
            "ละติจูด": 13.7245,
            "ลองจิจูด": 100.5633,
            "รหัสสถานี (WMO)": "48455",
            "แหล่งข้อมูล": "สถานีหลัก",
            "source": "wmo",
        }
    ]
    station_results = [
        {
            "รหัสสถานี": "48455",
            "ชื่อสถานี": "สถานีอุตุนิยมวิทยากรุงเทพฯ",
            "สถานะ": "สำเร็จ",
            "แหล่งที่มา": "สถานีหลัก",
            "รายละเอียดเพิ่มเติม": "ดึงข้อมูลจากสถานีหลักสำเร็จ",
        }
    ]
    sample_oni = pd.DataFrame({"year_month": ["2025-01"], "ONI_Index": [-0.7]})

    with patch("weather_fetcher.load_stations_with_meta", return_value=(SAMPLE_STATIONS, ["stations.json"])), patch(
        "weather_fetcher.fetch_stations_parallel",
        return_value=([sample_df], fetched, [], station_results),
    ), patch("weather_fetcher.fetch_oni_data", return_value=sample_oni):
        app = AppTest.from_file(APP_PATH, default_timeout=15).run()
        assert app.exception.len == 0
        assert app.title.values == ["ระบบรวบรวมและวิเคราะห์ข้อมูลอุตุนิยมวิทยา"]

        app.button[0].click().run()
        assert app.exception.len == 0
        assert app.session_state["weather_results"] is not None
        assert len(app.metric) == 4

        # Triggering a plain rerun (e.g. interacting with another widget) keeps results intact.
        app.run()
        assert app.exception.len == 0
        assert len(app.metric) == 4
