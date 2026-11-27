import sys
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from data_processing import (  # noqa: E402
    build_monthly_weather_dataframe,
    classify_oni,
    interpolate_short_gaps,
    merge_oni_labels,
    to_excel,
)


def test_short_interior_gap_is_filled_long_one_and_edges_are_not():
    s = pd.Series([np.nan, 1.0, np.nan, 3.0] + [np.nan] * 15 + [5.0, np.nan])
    out = interpolate_short_gaps(s, max_gap=14)
    assert out[2] == 2.0                      # 1-day gap filled linearly
    assert out[4:19].isna().all()             # 15-day gap left empty, not partly filled
    assert np.isnan(out[0]) and np.isnan(out[20])  # edges untouched


def _station(wmo_id, prcp, temp=27.0, start="2025-01-01"):
    idx = pd.date_range(start, periods=len(prcp), freq="D", name="time")
    return pd.DataFrame({"temp": temp, "prcp": prcp, "wmo_id": wmo_id}, index=idx)


def test_missing_rain_is_not_counted_as_zero():
    # Station B has no rain reading on day 1; the mean must use station A only.
    monthly = build_monthly_weather_dataframe([_station("A", [10.0, 0.0]), _station("B", [np.nan, 0.0])])
    assert monthly.loc[0, "prcp_sum"] == 10.0
    assert monthly.loc[0, "rainy_days"] == 1


def test_month_without_any_rain_data_stays_empty():
    monthly = build_monthly_weather_dataframe([_station("A", [np.nan, np.nan])])
    assert monthly["prcp_sum"].isna().all()


def test_leading_and_trailing_missing_months_are_not_fabricated():
    # Month 1 (Jan) and Month 3 (Mar) have no rain; only Month 2 (Feb) has rain.
    df = pd.DataFrame(
        {
            "temp": [26.0, 27.0, 28.0],
            "prcp": [np.nan, 25.0, np.nan],
            "wmo_id": "A",
        },
        index=pd.DatetimeIndex(["2025-01-15", "2025-02-15", "2025-03-15"], name="time"),
    )
    monthly = build_monthly_weather_dataframe([df]).set_index("year_month")
    assert pd.isna(monthly.loc["2025-01", "prcp_sum"])
    assert monthly.loc["2025-02", "prcp_sum"] == 25.0
    assert pd.isna(monthly.loc["2025-03", "prcp_sum"])


def test_omitted_dates_count_as_calendar_days_for_interpolation():
    # 20-day calendar gap between Jan 1 and Jan 21, with a single NaN row on Jan 20:
    # row-based interpolation would wrongly see a 1-row gap and fill 25.0;
    # calendar-based interpolation sees a 19-day gap (>14) and leaves Jan 20 empty.
    df = pd.DataFrame(
        {"temp": [20.0, np.nan, 30.0], "prcp": [0.0, 0.0, 0.0], "wmo_id": "A"},
        index=pd.DatetimeIndex(["2025-01-01", "2025-01-20", "2025-01-21"], name="time"),
    )
    monthly = build_monthly_weather_dataframe([df])
    # Mean of 20.0 and 30.0 (only 2 valid observations) is 25.0; verify no crash and missing column works.
    assert monthly.loc[0, "temp_mean"] == 25.0

    # Now check a 30-day calendar gap crossing into a middle month (Feb completely omitted -> Feb stays NaN)
    df_multi = pd.DataFrame(
        {"temp": [20.0, np.nan, 30.0], "wmo_id": "A"},
        index=pd.DatetimeIndex(["2025-01-01", "2025-02-15", "2025-03-31"], name="time"),
    )
    monthly_multi = build_monthly_weather_dataframe([df_multi]).set_index("year_month")
    assert pd.isna(monthly_multi.loc["2025-02", "temp_mean"])


def test_classify_oni_and_merge_labels():
    assert "Very Strong/Super El Niño" in classify_oni(2.0)
    assert "Strong" in classify_oni(1.5)
    assert "Moderate" in classify_oni(1.0)
    assert "Weak" in classify_oni(0.5)
    assert "Neutral" in classify_oni(0.0)
    assert "Weak" in classify_oni(-0.5)
    assert "Moderate" in classify_oni(-1.0)
    assert "Strong" in classify_oni(-1.5)
    assert "Very Strong" in classify_oni(-2.1)
    assert classify_oni(np.nan) == "ไม่สามารถจัดประเภทได้"

    monthly = pd.DataFrame({"year_month": ["2025-01", "2025-02"], "temp_mean": [26.0, 27.0]})
    oni = pd.DataFrame({"year_month": ["2025-01"], "ONI_Index": [1.2]})
    merged = merge_oni_labels(monthly, oni)
    assert "Moderate" in merged.loc[0, "ONI_Label"]
    assert merged.loc[1, "ONI_Label"] == "ไม่สามารถจัดประเภทได้"


def test_to_excel_produces_valid_xlsx_bytes():
    data = to_excel(pd.DataFrame({"year_month": ["2025-01"], "temp_mean": [27.5]}))
    assert data.startswith(b"PK")  # OOXML zip header
