"""Official NBA injury-report PDF fetcher and parser.

Uses `/usr/bin/pdftotext -layout` (or `pdftotext` on PATH). Network, parse, and
tool failures never raise out of `get_pregame_injuries`; callers get zero loads
and `injury_source="fallback_unavailable"`.
"""
from __future__ import annotations

import os
import re
import subprocess
import tempfile
from datetime import datetime, timedelta, timezone
from typing import Callable, Optional
from zoneinfo import ZoneInfo

import requests

ET = ZoneInfo("America/New_York")
UTC = timezone.utc

REPORT_URL = "https://ak-static.cms.nba.com/referee/injury/Injury-Report_{date}_{slot}.pdf"
HOURLY_SLOTS = ["11AM", "12PM", "01PM", "02PM", "03PM", "04PM", "05PM", "06PM", "07PM", "08PM", "09PM"]
STATUSES = ("Out", "Doubtful", "Questionable", "Probable", "Available")
STATUS_RE = re.compile(r"\b(Out|Doubtful|Questionable|Probable|Available)\b")
HEADER_RE = re.compile(
    r"Injury Report:\s*(\d{1,2})/(\d{1,2})/(\d{2,4})\s+(\d{1,2}):(\d{2})\s*([AP]M)",
    re.IGNORECASE,
)
GAME_DATE_RE = re.compile(r"\b(\d{2}/\d{2}/\d{4})\b")
GAME_TIME_RE = re.compile(r"\b(\d{1,2}:\d{2})\s*\(ET\)")
MATCHUP_RE = re.compile(r"\b([A-Z]{2,3})@([A-Z]{2,3})\b")
PAGE_RE = re.compile(r"^Page\s+\d+\s+of\s+\d+$", re.IGNORECASE)
PLAYER_RE = re.compile(
    r"([A-Za-z][A-Za-z .'\-]*?(?:\s+(?:Jr\.?|Sr\.?|II|III|IV|V))?),\s+"
    r"([A-Za-z][A-Za-z .'\-]*)"
)
SUFFIXES = {"jr", "sr", "ii", "iii", "iv", "v"}
DEFAULT_GS = 8.0
DEFAULT_PTS = 10.0
GS_TO_PTS = 1.25
MIN_ESTIMATED_PTS = 2.0
OUT_WEIGHTS = {"Out": 1.0, "Doubtful": 0.75}
Q_WEIGHTS = {"Questionable": 0.5}
NOT_YET_SUBMITTED = "NOT_YET_SUBMITTED"

TEAM_NAME_TO_CODE = {
    "Atlanta Hawks": "ATL",
    "Boston Celtics": "BOS",
    "Brooklyn Nets": "BKN",
    "Charlotte Hornets": "CHA",
    "Chicago Bulls": "CHI",
    "Cleveland Cavaliers": "CLE",
    "Dallas Mavericks": "DAL",
    "Denver Nuggets": "DEN",
    "Detroit Pistons": "DET",
    "Golden State Warriors": "GSW",
    "Houston Rockets": "HOU",
    "Indiana Pacers": "IND",
    "LA Clippers": "LAC",
    "Los Angeles Lakers": "LAL",
    "Memphis Grizzlies": "MEM",
    "Miami Heat": "MIA",
    "Milwaukee Bucks": "MIL",
    "Minnesota Timberwolves": "MIN",
    "New Orleans Pelicans": "NOP",
    "New York Knicks": "NYK",
    "Oklahoma City Thunder": "OKC",
    "Orlando Magic": "ORL",
    "Philadelphia 76ers": "PHI",
    "Phoenix Suns": "PHX",
    "Portland Trail Blazers": "POR",
    "Sacramento Kings": "SAC",
    "San Antonio Spurs": "SAS",
    "Toronto Raptors": "TOR",
    "Utah Jazz": "UTA",
    "Washington Wizards": "WAS",
}

CODE_ALIASES = {
    "ATL": "ATL", "BOS": "BOS", "BKN": "BKN", "BRK": "BKN", "CHA": "CHA", "CHO": "CHA",
    "CHI": "CHI", "CLE": "CLE", "DAL": "DAL", "DEN": "DEN", "DET": "DET",
    "GSW": "GSW", "GS": "GSW", "HOU": "HOU", "IND": "IND", "LAC": "LAC", "LAL": "LAL",
    "MEM": "MEM", "MIA": "MIA", "MIL": "MIL", "MIN": "MIN", "NOP": "NOP", "NO": "NOP",
    "NYK": "NYK", "NY": "NYK", "OKC": "OKC", "ORL": "ORL", "PHI": "PHI", "PHX": "PHX",
    "PHO": "PHX", "POR": "POR", "SAC": "SAC", "SAS": "SAS", "SA": "SAS", "TOR": "TOR",
    "UTA": "UTA", "UTAH": "UTA", "WAS": "WAS", "WSH": "WAS",
}

TEAM_NAME_ALIASES = {
    "Los Angeles Clippers": "LAC",
}

# Longest names first so "Los Angeles Lakers" wins over a shorter fragment.
_TEAM_NAMES_SORTED = sorted(
    list(TEAM_NAME_TO_CODE) + list(TEAM_NAME_ALIASES),
    key=len,
    reverse=True,
)

_REPORT_CACHE: dict[tuple[str, str], Optional[dict]] = {}


def clear_report_cache() -> None:
    _REPORT_CACHE.clear()


def canonical_team_code(code: Optional[str]) -> Optional[str]:
    if not code:
        return None
    return CODE_ALIASES.get(str(code).strip().upper())


def norm_player_name(name: str) -> str:
    if not name:
        return ""
    text = str(name).strip().lower()
    text = text.replace(".", " ")
    text = re.sub(r"[^a-z0-9,'\-\s]", " ", text)
    if "," in text:
        last, first = [part.strip() for part in text.split(",", 1)]
        tokens = (first + " " + last).split()
    else:
        tokens = text.replace(",", " ").split()
    cleaned = []
    for tok in tokens:
        bare = tok.replace("'", "").replace("-", "")
        if bare in SUFFIXES:
            continue
        cleaned.append(tok)
    return " ".join(cleaned)


def ensure_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


def to_et(value: datetime) -> datetime:
    return ensure_utc(value).astimezone(ET)


def slot_datetime_et(date_et_str: str, slot: str) -> datetime:
    date = datetime.strptime(date_et_str, "%Y-%m-%d").date()
    slot = slot.strip().upper()
    match = re.fullmatch(r"(\d{1,2})(?:_(\d{2}))?(AM|PM)", slot)
    if not match:
        raise ValueError(f"unrecognized injury-report slot: {slot}")
    hour = int(match.group(1))
    minute = int(match.group(2) or 0)
    ampm = match.group(3)
    if ampm == "AM":
        hour = 0 if hour == 12 else hour
    else:
        hour = hour if hour == 12 else hour + 12
    return datetime(date.year, date.month, date.day, hour, minute, tzinfo=ET)


def _format_hourly_slot(dt_et: datetime) -> str:
    hour = dt_et.hour
    ampm = "AM" if hour < 12 else "PM"
    hour12 = hour % 12
    if hour12 == 0:
        hour12 = 12
    return f"{hour12:02d}{ampm}"


def _format_minute_slot(dt_et: datetime) -> str:
    hour = dt_et.hour
    ampm = "AM" if hour < 12 else "PM"
    hour12 = hour % 12
    if hour12 == 0:
        hour12 = 12
    return f"{hour12:02d}_{dt_et.minute:02d}{ampm}"


def select_report_slots(tipoff_utc: datetime, as_of_utc: datetime) -> list[tuple[str, str]]:
    """Candidate (date_et, slot) strictly before tipoff ET and <= as_of ET, newest first."""
    tip_et = to_et(tipoff_utc)
    as_of_et = to_et(as_of_utc)
    candidates: list[tuple[datetime, str, str]] = []
    start_day = (tip_et.date() - timedelta(days=1))
    end_day = tip_et.date()
    day = start_day
    while day <= end_day:
        date_str = day.isoformat()
        # 15-minute grid covering overnight through late reports.
        cursor = datetime(day.year, day.month, day.day, 0, 0, tzinfo=ET)
        end = datetime(day.year, day.month, day.day, 23, 45, tzinfo=ET)
        while cursor <= end:
            slot = _format_minute_slot(cursor)
            candidates.append((cursor, date_str, slot))
            cursor += timedelta(minutes=15)
        for slot in HOURLY_SLOTS:
            slot_dt = slot_datetime_et(date_str, slot)
            candidates.append((slot_dt, date_str, slot))
        day += timedelta(days=1)

    filtered = [
        (dt, date_str, slot)
        for dt, date_str, slot in candidates
        if dt < tip_et and dt <= as_of_et
    ]
    filtered.sort(key=lambda item: (item[0], item[2]), reverse=True)
    # Deduplicate identical timestamps keeping 15-min label first (already sorted).
    seen = set()
    out = []
    for _dt, date_str, slot in filtered:
        key = (date_str, slot)
        if key in seen:
            continue
        seen.add(key)
        out.append(key)
    return out


def _parse_header(text: str) -> tuple[Optional[str], Optional[int]]:
    match = HEADER_RE.search(text or "")
    if not match:
        return None, None
    month, day, year, hour, minute, ampm = match.groups()
    year_i = int(year)
    if year_i < 100:
        year_i += 2000
    hour_i = int(hour)
    minute_i = int(minute)
    ampm = ampm.upper()
    if ampm == "AM":
        hour_i = 0 if hour_i == 12 else hour_i
    else:
        hour_i = hour_i if hour_i == 12 else hour_i + 12
    report_date = f"{year_i:04d}-{int(month):02d}-{int(day):02d}"
    return report_date, hour_i * 60 + minute_i


def _find_team_name(line: str) -> Optional[str]:
    for name in _TEAM_NAMES_SORTED:
        if name in line:
            return name if name in TEAM_NAME_TO_CODE else "LA Clippers"
    return None


def _game_date_iso(raw: str) -> str:
    month, day, year = raw.split("/")
    return f"{int(year):04d}-{int(month):02d}-{int(day):02d}"


def _game_min(raw: str) -> int:
    hour, minute = raw.split(":")
    return int(hour) * 60 + int(minute)


def parse_injury_text(text: str) -> tuple[Optional[str], Optional[int], list[dict]]:
    report_date, report_min = _parse_header(text or "")
    rows: list[dict] = []
    game_date = None
    game_min = None
    matchup = None
    team_code = None
    pending_reason = ""

    for raw_line in (text or "").splitlines():
        line = raw_line.replace("\x0c", " ").rstrip()
        stripped = line.strip()
        if not stripped:
            continue
        if HEADER_RE.search(stripped) or stripped.startswith("Game Date") or PAGE_RE.match(stripped):
            continue

        date_match = GAME_DATE_RE.search(stripped)
        if date_match:
            game_date = _game_date_iso(date_match.group(1))
        time_match = GAME_TIME_RE.search(stripped)
        if time_match:
            game_min = _game_min(time_match.group(1))
        match_match = MATCHUP_RE.search(stripped)
        if match_match:
            away = canonical_team_code(match_match.group(1)) or match_match.group(1)
            home = canonical_team_code(match_match.group(2)) or match_match.group(2)
            matchup = f"{away}@{home}"
        team_name = _find_team_name(stripped)
        if team_name:
            team_code = TEAM_NAME_TO_CODE[team_name]

        if "NOT YET SUBMITTED" in stripped.upper():
            pending_reason = ""
            rows.append(
                {
                    "game_date": game_date,
                    "game_min": game_min,
                    "matchup": matchup,
                    "team_code": team_code,
                    "player": "",
                    "player_norm": "",
                    "status": NOT_YET_SUBMITTED,
                    "reason": "NOT YET SUBMITTED",
                }
            )
            continue

        status_match = STATUS_RE.search(stripped)
        if status_match:
            status = status_match.group(1)
            before = stripped[: status_match.start()].strip()
            after = stripped[status_match.end() :].strip()
            cleaned = GAME_DATE_RE.sub(" ", before)
            cleaned = GAME_TIME_RE.sub(" ", cleaned)
            cleaned = MATCHUP_RE.sub(" ", cleaned)
            for name in _TEAM_NAMES_SORTED:
                cleaned = cleaned.replace(name, " ")
            cleaned = re.sub(r"\s+", " ", cleaned).strip()
            player_match = PLAYER_RE.search(cleaned)
            if not player_match:
                pending_reason = ""
                continue
            player = f"{player_match.group(1).strip()}, {player_match.group(2).strip()}"
            reason = " ".join(part for part in (pending_reason, after) if part).strip()
            pending_reason = ""
            rows.append(
                {
                    "game_date": game_date,
                    "game_min": game_min,
                    "matchup": matchup,
                    "team_code": team_code,
                    "player": player,
                    "player_norm": norm_player_name(player),
                    "status": status,
                    "reason": reason,
                }
            )
            continue

        # Reason wrap: keep as prefix if the next line is a player, otherwise
        # append to the previous player.
        looks_like_reason = bool(
            re.search(r"Injury/Illness|G League|Health and Safety|Personal|Not With Team|Rest", stripped, re.I)
        ) or (rows and not team_name and not match_match and not date_match)
        if looks_like_reason:
            if pending_reason:
                pending_reason = f"{pending_reason} {stripped}".strip()
            elif rows and not team_name:
                prev = rows[-1]
                prev["reason"] = f"{prev.get('reason', '')} {stripped}".strip()
            else:
                pending_reason = stripped
        elif not rows:
            pending_reason = stripped

    return report_date, report_min, rows


def fetch_report_pdf(url: str, timeout: float = 8.0) -> Optional[bytes]:
    try:
        response = requests.get(
            url,
            timeout=timeout,
            headers={"User-Agent": "Mozilla/5.0 (compatible; sports-predictor/1.0)"},
        )
        if response.status_code != 200:
            return None
        content = response.content or b""
        if not content.startswith(b"%PDF"):
            return None
        return content
    except Exception:
        return None


def extract_pdf_text(
    pdf_bytes: bytes,
    pdftotext_bin: str = "pdftotext",
    timeout: float = 10.0,
) -> Optional[str]:
    if not pdf_bytes or not pdf_bytes.startswith(b"%PDF"):
        return None
    binary = pdftotext_bin
    if binary == "pdftotext" and os.path.exists("/usr/bin/pdftotext"):
        binary = "/usr/bin/pdftotext"
    try:
        proc = subprocess.run(
            [binary, "-layout", "-", "-"],
            input=pdf_bytes,
            capture_output=True,
            timeout=timeout,
            check=True,
        )
        text = proc.stdout.decode("utf-8", errors="replace")
        return text if text.strip() else None
    except (FileNotFoundError, subprocess.TimeoutExpired, subprocess.CalledProcessError, OSError):
        try:
            with tempfile.NamedTemporaryFile(suffix=".pdf", delete=True) as tmp:
                tmp.write(pdf_bytes)
                tmp.flush()
                proc = subprocess.run(
                    [binary, "-layout", tmp.name, "-"],
                    capture_output=True,
                    timeout=timeout,
                    check=True,
                )
            text = proc.stdout.decode("utf-8", errors="replace")
            return text if text.strip() else None
        except Exception:
            return None
    except Exception:
        return None


def _pts_from_gs(gs: float) -> float:
    """Estimate PPG from GameScore. NBA GS:PPG is about 1.25 (gs=8 -> 10.0)."""
    return round(max(MIN_ESTIMATED_PTS, float(gs) * GS_TO_PTS), 2)


def load_player_stats(path: str = "player_impact_map.pkl") -> dict:
    """Load per-player gs/pts keyed by norm_player_name. Missing files return {}."""
    if not path or not os.path.exists(path):
        return {}
    raw = None
    try:
        import joblib
        raw = joblib.load(path)
    except Exception:
        try:
            import pickle
            with open(path, "rb") as handle:
                raw = pickle.load(handle)
        except Exception:
            return {}
    if not isinstance(raw, dict):
        return {}
    stats: dict[str, dict] = {}
    for name, value in raw.items():
        key = norm_player_name(str(name or ""))
        if not key:
            continue
        gs = DEFAULT_GS
        pts = DEFAULT_PTS
        if isinstance(value, dict):
            try:
                gs = float(value.get("gs", value.get("game_score", DEFAULT_GS)))
            except (TypeError, ValueError):
                gs = DEFAULT_GS
            try:
                pts = float(value.get("pts", value.get("points", DEFAULT_PTS)))
            except (TypeError, ValueError):
                pts = DEFAULT_PTS
        else:
            try:
                gs = float(value)
            except (TypeError, ValueError):
                continue
            pts = _pts_from_gs(gs)
        stats[key] = {"gs": gs, "pts": pts}
    return stats


def _player_gs_pts(player_norm: str, player_stats: Optional[dict]) -> tuple[float, float]:
    if not player_stats:
        return DEFAULT_GS, DEFAULT_PTS
    raw = player_stats.get(player_norm)
    if raw is None:
        return DEFAULT_GS, DEFAULT_PTS
    if isinstance(raw, dict):
        gs = raw.get("gs", raw.get("game_score", DEFAULT_GS))
        pts = raw.get("pts", raw.get("points", DEFAULT_PTS))
        try:
            return float(gs), float(pts)
        except (TypeError, ValueError):
            return DEFAULT_GS, DEFAULT_PTS
    try:
        gs = float(raw)
        return gs, _pts_from_gs(gs)
    except (TypeError, ValueError):
        return DEFAULT_GS, DEFAULT_PTS


def compute_injury_load(entries: list[dict], player_stats: Optional[dict] = None) -> dict:
    out_gs = out_pts = q_gs = q_pts = 0.0
    for entry in entries or []:
        status = str(entry.get("status") or "").strip()
        player_norm = entry.get("player_norm") or norm_player_name(entry.get("player") or "")
        gs, pts = _player_gs_pts(player_norm, player_stats)
        if status in OUT_WEIGHTS:
            weight = OUT_WEIGHTS[status]
            out_gs += gs * weight
            out_pts += pts * weight
        elif status in Q_WEIGHTS:
            weight = Q_WEIGHTS[status]
            q_gs += gs * weight
            q_pts += pts * weight
    return {"out_gs": out_gs, "out_pts": out_pts, "q_gs": q_gs, "q_pts": q_pts}


SIDELINED_STATUSES = {"Out", "Doubtful", "Questionable"}


def _prior_out_names_for_team(prior_out_players: Optional[dict], team_code: Optional[str]) -> list[str]:
    if not prior_out_players or not isinstance(prior_out_players, dict) or not team_code:
        return []
    keys = {team_code, canonical_team_code(team_code)}
    names: list[str] = []
    for key, value in prior_out_players.items():
        key_code = canonical_team_code(str(key)) or str(key).strip().upper()
        if key_code not in keys and str(key).strip().upper() not in keys:
            continue
        if isinstance(value, dict):
            names.extend(str(item) for item in value.keys())
        elif isinstance(value, (list, tuple, set)):
            names.extend(str(item) for item in value)
        elif value:
            names.append(str(value))
    return names


def compute_returning_load(
    entries: list[dict],
    player_stats: Optional[dict] = None,
    prior_out_players: Optional[list] = None,
) -> dict:
    """Players listed Available, or previously Out/Doubtful and no longer sidelined."""
    ret_gs = ret_pts = 0.0
    seen: set[str] = set()
    today_status: dict[str, str] = {}
    for entry in entries or []:
        player_norm = entry.get("player_norm") or norm_player_name(entry.get("player") or "")
        status = str(entry.get("status") or "").strip()
        if player_norm:
            today_status[player_norm] = status
        if status == "Available" and player_norm and player_norm not in seen:
            gs, pts = _player_gs_pts(player_norm, player_stats)
            ret_gs += gs
            ret_pts += pts
            seen.add(player_norm)
    for name in prior_out_players or []:
        player_norm = norm_player_name(name)
        if not player_norm or player_norm in seen:
            continue
        status = today_status.get(player_norm)
        if status in SIDELINED_STATUSES:
            continue
        gs, pts = _player_gs_pts(player_norm, player_stats)
        ret_gs += gs
        ret_pts += pts
        seen.add(player_norm)
    return {"ret_gs": ret_gs, "ret_pts": ret_pts}


def _is_unsubmitted_status(status: Optional[str]) -> bool:
    text = str(status or "").strip().upper().replace(" ", "_")
    return text == NOT_YET_SUBMITTED


def _out_player_norms(entries: list[dict]) -> list[str]:
    names: list[str] = []
    seen: set[str] = set()
    for entry in entries or []:
        status = str(entry.get("status") or "").strip()
        if status not in OUT_WEIGHTS:
            continue
        player_norm = entry.get("player_norm") or norm_player_name(entry.get("player") or "")
        if player_norm and player_norm not in seen:
            names.append(player_norm)
            seen.add(player_norm)
    return names


def _zero_injury_payload(source: str = "fallback_unavailable") -> dict:
    payload = {"injury_source": source}
    for side in ("home", "away"):
        for metric in ("out_gs", "out_pts", "q_gs", "q_pts", "ret_gs", "ret_pts"):
            payload[f"{side}_{metric}"] = 0.0
        payload[f"{side}_out_players"] = []
    for metric in ("out_gs", "out_pts", "q_gs", "q_pts", "ret_gs", "ret_pts"):
        payload[f"diff_{metric}"] = 0.0
        payload[f"sum_{metric}"] = 0.0
    return payload


def _cached_report(
    date_et: str,
    slot: str,
    fetcher: Callable,
) -> Optional[dict]:
    key = (date_et, slot)
    if key in _REPORT_CACHE:
        return _REPORT_CACHE[key]
    url = REPORT_URL.format(date=date_et, slot=slot)
    parsed = None
    try:
        pdf_bytes = fetcher(url, timeout=8.0)
        if pdf_bytes:
            text = extract_pdf_text(pdf_bytes)
            if text:
                report_date, report_min, rows = parse_injury_text(text)
                if rows or report_date:
                    parsed = {
                        "report_date": report_date,
                        "report_min": report_min,
                        "rows": rows,
                    }
    except Exception:
        parsed = None
    _REPORT_CACHE[key] = parsed
    return parsed


def _rows_for_game(rows: list[dict], game_date_et: str, home_code: str, away_code: str) -> list[dict]:
    home = canonical_team_code(home_code)
    away = canonical_team_code(away_code)
    matched = []
    for row in rows:
        row_home_away = {canonical_team_code(row.get("team_code"))}
        matchup = row.get("matchup") or ""
        if "@" in matchup:
            a, h = matchup.split("@", 1)
            row_home_away.update({canonical_team_code(a), canonical_team_code(h)})
        if home not in row_home_away and away not in row_home_away:
            continue
        if row.get("game_date") and row.get("game_date") != game_date_et:
            # Allow previous-night reports that still list this game date.
            if row.get("game_date") != game_date_et:
                continue
        matched.append(row)
    # Keep only this matchup's two teams.
    return [
        row
        for row in matched
        if canonical_team_code(row.get("team_code")) in {home, away}
    ]


def report_header_datetime_et(report_date: Optional[str], report_min: Optional[int]) -> Optional[datetime]:
    if report_date is None or report_min is None:
        return None
    try:
        year, month, day = [int(part) for part in str(report_date).split("-")]
        minutes = int(report_min)
        hour, minute = divmod(minutes, 60)
        return datetime(year, month, day, hour, minute, tzinfo=ET)
    except Exception:
        return None


def header_is_strictly_pregame(
    report: Optional[dict],
    tipoff_et: datetime,
    as_of_et: datetime,
) -> bool:
    if not report:
        return False
    report_dt_et = report_header_datetime_et(report.get("report_date"), report.get("report_min"))
    if report_dt_et is None:
        return False
    return report_dt_et < tipoff_et and report_dt_et <= as_of_et


def get_pregame_injuries(
    game_date_utc: datetime,
    home_code: str,
    away_code: str,
    as_of_utc: Optional[datetime] = None,
    player_stats: Optional[dict] = None,
    fetcher=None,
    prior_out_players: Optional[dict] = None,
) -> dict:
    try:
        if game_date_utc is None:
            return _zero_injury_payload()
        as_of = ensure_utc(as_of_utc or datetime.now(UTC))
        tipoff = ensure_utc(game_date_utc)
        tipoff_et = to_et(tipoff)
        as_of_et = to_et(as_of)
        game_date_et = tipoff_et.date().isoformat()
        fetch = fetcher or fetch_report_pdf
        slots = select_report_slots(tipoff, as_of)
        home = canonical_team_code(home_code)
        away = canonical_team_code(away_code)
        for date_et, slot in slots:
            report = _cached_report(date_et, slot, fetch)
            if not report:
                continue
            if not header_is_strictly_pregame(report, tipoff_et, as_of_et):
                continue
            rows = _rows_for_game(report.get("rows") or [], game_date_et, home_code, away_code)
            if not rows:
                continue
            unsubmitted_teams = {
                canonical_team_code(row.get("team_code"))
                for row in rows
                if _is_unsubmitted_status(row.get("status"))
            }
            if home in unsubmitted_teams or away in unsubmitted_teams:
                continue
            rows = [row for row in rows if not _is_unsubmitted_status(row.get("status"))]
            if not rows:
                continue
            home_rows = [r for r in rows if canonical_team_code(r.get("team_code")) == home]
            away_rows = [r for r in rows if canonical_team_code(r.get("team_code")) == away]
            home_load = compute_injury_load(home_rows, player_stats)
            away_load = compute_injury_load(away_rows, player_stats)
            home_ret = compute_returning_load(
                home_rows, player_stats, _prior_out_names_for_team(prior_out_players, home)
            )
            away_ret = compute_returning_load(
                away_rows, player_stats, _prior_out_names_for_team(prior_out_players, away)
            )
            payload = _zero_injury_payload("nba_official_pdf")
            for metric in ("out_gs", "out_pts", "q_gs", "q_pts"):
                payload[f"home_{metric}"] = float(home_load[metric])
                payload[f"away_{metric}"] = float(away_load[metric])
                payload[f"diff_{metric}"] = payload[f"home_{metric}"] - payload[f"away_{metric}"]
                payload[f"sum_{metric}"] = payload[f"home_{metric}"] + payload[f"away_{metric}"]
            for metric in ("ret_gs", "ret_pts"):
                payload[f"home_{metric}"] = float(home_ret[metric])
                payload[f"away_{metric}"] = float(away_ret[metric])
                payload[f"diff_{metric}"] = payload[f"home_{metric}"] - payload[f"away_{metric}"]
                payload[f"sum_{metric}"] = payload[f"home_{metric}"] + payload[f"away_{metric}"]
            payload["report_date"] = report.get("report_date")
            payload["report_slot"] = slot
            payload["home_out_players"] = _out_player_norms(home_rows)
            payload["away_out_players"] = _out_player_norms(away_rows)
            return payload
        return _zero_injury_payload()
    except Exception:
        return _zero_injury_payload()
