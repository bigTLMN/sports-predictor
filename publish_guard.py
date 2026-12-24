"""Publish-time checks that block contradictory match write-ups and facts."""
from __future__ import annotations

import json
from datetime import date as date_type
from typing import Any, Optional

from insight_writer import LEAGUE_NET_MARGIN_TOLERANCE, season_start_date

EDGE_TOLERANCE = 1e-6
LINE_TOLERANCE = 1e-6


def _as_dict(value: Any) -> dict:
    if isinstance(value, dict):
        return value
    if isinstance(value, str) and value.strip():
        try:
            parsed = json.loads(value)
        except ValueError:
            return {}
        return parsed if isinstance(parsed, dict) else {}
    return {}


def _as_float(value: Any) -> Optional[float]:
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _as_date(value: Any) -> Optional[date_type]:
    if value is None or value == "":
        return None
    if isinstance(value, date_type):
        return value
    try:
        return date_type.fromisoformat(str(value)[:10])
    except ValueError:
        return None


def _section_text(text: str, headers: tuple[str, ...]) -> str:
    if not text:
        return ""
    lines = text.splitlines()
    collecting = False
    kept = []
    for line in lines:
        if line.startswith("## "):
            collecting = line.strip() in headers
            if collecting:
                kept.append(line)
            continue
        if collecting:
            kept.append(line)
    return "\n".join(kept)


def validate_pick_publish_gate(pick: dict, match_date: Optional[str]) -> list[str]:
    errors: list[str] = []
    facts = _as_dict(pick.get("analysis_facts"))
    projection = facts.get("projection") if isinstance(facts.get("projection"), dict) else {}
    model_margin = _as_float(projection.get("model_margin"))
    market_margin = _as_float(projection.get("market_margin"))
    edge = _as_float(projection.get("edge"))
    market_line = _as_float(projection.get("market_line"))
    model_line = _as_float(projection.get("model_line"))

    if model_margin is not None and market_margin is not None and edge is not None:
        if abs((model_margin - market_margin) - edge) > EDGE_TOLERANCE:
            errors.append(
                f"projection edge {edge} != model_margin - market_margin "
                f"({model_margin} - {market_margin})"
            )

    if market_line is not None:
        if market_margin is None:
            errors.append(f"market_line {market_line} is present but market_margin is missing")
        elif abs(market_line + market_margin) > LINE_TOLERANCE:
            errors.append(
                f"market_line {market_line} is not the opposite of market_margin {market_margin}"
            )

    if model_line is not None:
        if model_margin is None:
            errors.append(f"model_line {model_line} is present but model_margin is missing")
        elif abs(model_line + model_margin) > LINE_TOLERANCE:
            errors.append(
                f"model_line {model_line} is not the opposite of model_margin {model_margin}"
            )

    if market_line is not None and model_line is not None:
        if edge is None:
            errors.append(
                f"market_line {market_line} and model_line {model_line} are present but edge is missing"
            )
        elif abs((market_line - model_line) - edge) > LINE_TOLERANCE:
            errors.append(
                f"projection edge {edge} != market_line - model_line "
                f"({market_line} - {model_line})"
            )

    en = pick.get("analysis_content") or ""
    zh = pick.get("analysis_content_zh") or ""
    combined = f"{en}\n{zh}"
    rows = facts.get("rows") if isinstance(facts.get("rows"), list) else []
    has_profile_section = ("## 數據體質" in zh) or ("## Statistical Profile" in en)
    if rows or has_profile_section:
        through = _as_date(facts.get("profile_through"))
        start = None
        if match_date:
            try:
                start = season_start_date(match_date)
            except ValueError:
                start = None
        match_day = _as_date(match_date) if match_date else None
        if (
            through is None
            or start is None
            or through < start
            or match_day is None
            or through >= match_day
        ):
            errors.append(
                f"statistical profile_through {facts.get('profile_through')} is outside the current season"
            )
        net_row = next((row for row in rows if isinstance(row, dict) and row.get("key") == "net"), None)
        net_avg = _as_float(net_row.get("avg")) if net_row else None
        if net_avg is not None and abs(net_avg) > LEAGUE_NET_MARGIN_TOLERANCE:
            errors.append(f"league net margin average {net_avg} is not near zero")

    start_for_text = None
    if match_date:
        try:
            start_for_text = season_start_date(match_date)
            match_day = _as_date(match_date)
        except ValueError:
            match_day = None
    else:
        match_day = None
    current_season = bool(match_day and start_for_text and match_day >= start_for_text)
    profile_copy = _section_text(en, ("## Statistical Profile",)) + "\n" + _section_text(zh, ("## 數據體質",))
    if current_season:
        stale_needles = ("2026-06-13", "聯盟平均 -4.7", "league avg -4.7")
        # Head-to-head can mention a previous-season meeting date; gate the profile
        # section, and also profile-specific leftover strings in the rest of the copy.
        if has_profile_section:
            for needle in stale_needles:
                if needle in profile_copy:
                    errors.append(f"stale previous-season profile string present: {needle}")
        elif any(n in combined for n in ("聯盟平均 -4.7", "league avg -4.7", "資料到 2026-06-13", "through 2026-06-13")):
            errors.append("stale previous-season profile string present in published copy")

    if "市場開" in zh and "模型估" in zh and "與盤口差" in zh:
        errors.append("legacy mixed-sign conclusion sentence is still published")
    if "Our projection is" in en and "a gap of" in en and "The market has" in en:
        errors.append("legacy mixed-sign English conclusion sentence is still published")
    return errors


def validate_snapshot_payload(payload: dict) -> list[str]:
    errors: list[str] = []
    for pick in payload.get("picks") or []:
        match = pick.get("matches") if isinstance(pick.get("matches"), dict) else {}
        match_date = match.get("date") or pick.get("date")
        for err in validate_pick_publish_gate(pick, match_date):
            errors.append(f"match {pick.get('match_id')}: {err}")
    return errors
