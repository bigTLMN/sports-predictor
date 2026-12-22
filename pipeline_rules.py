"""Pure pipeline rules for pick locking and posted-line checks.

This module does not load models, so unit tests can import it directly.
"""
from __future__ import annotations

import json
import os
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

DEFAULT_LOCK_MINUTES = 15
FINISHED_OR_LIVE_STATUSES = (
    "STATUS_FINAL",
    "STATUS_FINISHED",
    "Final",
    "STATUS_IN_PROGRESS",
)


def lock_minutes(raw: Optional[str] = None) -> int:
    value = os.environ.get("PICK_LOCK_MINUTES") if raw is None else raw
    if value in (None, ""):
        return DEFAULT_LOCK_MINUTES
    try:
        minutes = int(value)
    except (TypeError, ValueError):
        return DEFAULT_LOCK_MINUTES
    return minutes if minutes >= 0 else DEFAULT_LOCK_MINUTES


def ensure_utc(now: datetime) -> datetime:
    if now.tzinfo is None:
        return now.replace(tzinfo=timezone.utc)
    return now.astimezone(timezone.utc)


def parse_utc(value: Any) -> Optional[datetime]:
    if value in (None, ""):
        return None
    text = str(value).strip()
    if not text:
        return None
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None
    return ensure_utc(parsed)


def real_line(value: Any) -> Optional[float]:
    """Return a posted numeric line. 0.0 is valid; missing/blank is None."""
    if value is None:
        return None
    if isinstance(value, str) and value.strip() == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def candidate_date_bounds(now: datetime, predict_days: int = 1) -> tuple[str, str]:
    """Inclusive start date and exclusive end date for SQL candidate lookup.

    Starts one UTC day before today so late US tips and timezone spillover
    are not dropped by a date-only `matches.date` comparison.
    """
    today = ensure_utc(now).date()
    start = today - timedelta(days=1)
    end = today + timedelta(days=int(predict_days) + 1)
    return start.isoformat(), end.isoformat()


def match_start_utc(match: dict) -> Optional[datetime]:
    return parse_utc(match.get("start_time"))


def is_status_blocked(match: dict) -> bool:
    return match.get("status") in FINISHED_OR_LIVE_STATUSES


def is_before_lock(match: dict, now: datetime, lock_minutes_value: Optional[int] = None) -> bool:
    """True only when tip time is known and now is still before start - lock."""
    start = match_start_utc(match)
    if start is None:
        # Conservative: unknown tip time is treated as already locked.
        return False
    minutes = DEFAULT_LOCK_MINUTES if lock_minutes_value is None else int(lock_minutes_value)
    lock_at = start - timedelta(minutes=minutes)
    return ensure_utc(now) < lock_at


def is_pick_updatable(match: dict, now: datetime, lock_minutes: Optional[int] = None) -> bool:
    if is_status_blocked(match):
        return False
    minutes = lock_minutes if lock_minutes is not None else lock_minutes_from_env()
    return is_before_lock(match, now, minutes)


def lock_minutes_from_env() -> int:
    return lock_minutes()


def candidate_matches(conn, now: datetime, predict_days: int = 1) -> list[dict]:
    start, end = candidate_date_bounds(now, predict_days)
    rows = conn.execute(
        """
        SELECT m.*, h.code AS home_code, h.nba_team_id AS home_nba,
               a.code AS away_code, a.nba_team_id AS away_nba
        FROM matches m
        JOIN teams h ON h.id = m.home_team_id
        JOIN teams a ON a.id = m.away_team_id
        WHERE m.date >= ? AND m.date < ?
        ORDER BY m.date, m.start_time, m.id
        """,
        (start, end),
    ).fetchall()
    matches = []
    for row in rows:
        item = dict(row)
        item["home_team"] = {"code": row["home_code"], "nba_team_id": row["home_nba"]}
        item["away_team"] = {"code": row["away_code"], "nba_team_id": row["away_nba"]}
        matches.append(item)
    return matches


def updatable_matches(
    conn,
    now: datetime,
    predict_days: int = 1,
    lock_minutes: Optional[int] = None,
) -> list[dict]:
    minutes = lock_minutes if lock_minutes is not None else lock_minutes_from_env()
    return [
        match
        for match in candidate_matches(conn, now, predict_days)
        if is_pick_updatable(match, now, minutes)
    ]


def reload_match(conn, match_id: int) -> Optional[dict]:
    row = conn.execute("SELECT * FROM matches WHERE id=?", (match_id,)).fetchone()
    return dict(row) if row else None


def is_recommended_underdog(vegas_spread: float, rec_id: int, home_team_id: int) -> bool:
    if rec_id == home_team_id:
        return vegas_spread > 0
    return vegas_spread < 0


def spread_pick_fields(
    raw_spread: Any,
    pred_margin: float,
    home_team_id: int,
    away_team_id: int,
    spread_confidence: Optional[float],
    ou_confidence: Optional[float],
    policy_b_disable: Optional[bool] = None,
    policy_b_min_abs_line: Optional[float] = None,
) -> dict:
    line = real_line(raw_spread)
    if line is None:
        return {
            "recommended_team_id": None,
            "line_info": "",
            "confidence_score": ou_confidence,
            "withhold_spread": False,
            "has_spread_line": False,
            "vegas_spread": None,
            "spread_logic": "No posted spread at pick time; spread side withheld.",
            "spread_logic_zh": "選邊當下沒有讓分盤口，本場不發佈讓分建議。",
        }

    cutoff = line * -1
    rec_id = home_team_id if pred_margin > cutoff else away_team_id
    if policy_b_disable is None:
        policy_b_disable = os.getenv("SPREAD_POLICY_B_DISABLE", "false").lower() == "true"
    if policy_b_min_abs_line is None:
        policy_b_min_abs_line = float(os.getenv("SPREAD_POLICY_B_MIN_ABS_LINE", "12.0"))
    withhold = (
        not policy_b_disable
        and is_recommended_underdog(line, rec_id, home_team_id)
        and abs(line) >= float(policy_b_min_abs_line)
    )
    if withhold:
        return {
            "recommended_team_id": rec_id,
            "line_info": "",
            "confidence_score": ou_confidence,
            "withhold_spread": True,
            "has_spread_line": True,
            "vegas_spread": line,
            "spread_logic": "Spread pick withheld (large underdog filter).",
            "spread_logic_zh": "因大受讓政策，本場不發佈讓分建議。",
        }
    return {
        "recommended_team_id": rec_id,
        "line_info": str(line),
        "confidence_score": spread_confidence,
        "withhold_spread": False,
        "has_spread_line": True,
        "vegas_spread": line,
        "spread_logic": None,
        "spread_logic_zh": None,
    }


def total_pick_fields(raw_total: Any, pred_total: float) -> dict:
    line = real_line(raw_total)
    if line is None:
        return {"ou_pick": None, "ou_line": None, "ou_confidence": None, "vegas_total": None}
    ou_pick = "OVER" if pred_total > line else "UNDER"
    ou_conf = min(50 + int(abs(pred_total - line) * 3), 90)
    return {
        "ou_pick": ou_pick,
        "ou_line": float(line),
        "ou_confidence": ou_conf,
        "vegas_total": float(line),
    }


def published_spread_for_grading(recommended_team_id: Any, line_info: Any) -> bool:
    if recommended_team_id is None:
        return False
    if line_info is None:
        # Legacy rows may lack a saved line; grading may fall back to matches.
        return True
    if isinstance(line_info, str) and line_info.strip() == "":
        return False
    return real_line(line_info) is not None


def parse_analysis_facts(raw: Any) -> Optional[dict]:
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str) and raw:
        try:
            parsed = json.loads(raw)
        except ValueError:
            return None
        return parsed if isinstance(parsed, dict) else None
    return None


def insight_failure_analysis_facts(total_is_default: bool) -> dict:
    """Minimal facts written when insight_writer.build_insight fails.

    Historical rows are left unchanged unless the current pipeline rewrites
    them before lock. The marker records whether this run posted a real total.
    """
    return {"projection": {"total_is_default": bool(total_is_default)}}


def historical_default_total(ou_line: Any, analysis_facts: Any) -> bool:
    """True when a saved total should be treated as the old 225.0 placeholder.

    Prefer analysis_facts.projection.total_is_default only when that value is
    an explicit boolean. Null or other non-boolean values are ignored.
    Historical 225.0 without an explicit total_is_default=False is treated as
    the placeholder and is not settled.
    """
    facts = parse_analysis_facts(analysis_facts)
    if isinstance(facts, dict):
        projection = facts.get("projection")
        if isinstance(projection, dict) and "total_is_default" in projection:
            flag = projection.get("total_is_default")
            if isinstance(flag, bool):
                return flag
    return real_line(ou_line) == 225.0


def historical_missing_spread(line_info: Any, analysis_facts: Any) -> bool:
    """Old picker stored line_info 0.0 when no spread was posted.

    Identify those rows only when pick-time facts exist and
    analysis_facts.probability.win_market is null. Rows without facts are left
    alone so a real pick'em is not treated as a missing line.
    """
    line = real_line(line_info)
    if line is None or line != 0.0:
        return False
    facts = parse_analysis_facts(analysis_facts)
    if not facts:
        return False
    probability = facts.get("probability")
    if not isinstance(probability, dict) or "win_market" not in probability:
        return False
    return probability.get("win_market") is None
