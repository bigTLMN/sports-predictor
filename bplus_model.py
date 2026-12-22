"""B+ (R31B) multi-season pre-game injury model.

Spread is a ridge residual vs the posted home line. Totals are a logistic
over/under classifier. Features are built strictly before each game's result.
"""
from __future__ import annotations

import math
import os
import tempfile
from datetime import datetime, timezone
from typing import Any, Optional

import joblib
import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression, Ridge
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

MODEL_VERSION = "bplus_r31b_v1"
F_INJ_SP = ["elo_m", "diff_m10", "diff_b2b", "diff_out_gs", "diff_q_gs", "diff_ret_gs", "vegas_spread"]
F_INJ_OU = ["sum_t10", "sum_b2b", "sum_out_pts", "sum_q_pts", "sum_ret_pts", "vegas_total"]
SPREAD_THRESHOLD = 1.0
OU_THRESHOLD = 0.50
MIN_TRAIN_ROWS = 20
ELO_INIT = 1500.0
ELO_HOME_ADV = 65.0
ELO_M_SCALE = 28.0
ELO_SEASON_REGRESS = 0.75
ELO_SEASON_TARGET = 375.0
ELO_K_SCALE = 20.0
DEFAULT_T10_TOTAL = 228.0
DEFAULT_MODEL_PATH = "model_bplus.pkl"
DEFAULT_PREGAME_TRAINING_CSV = "bplus_pregame_training.csv"
SPREAD_INJURY_FEATURES = ["diff_out_gs", "diff_q_gs", "diff_ret_gs"]
OU_INJURY_FEATURES = ["sum_out_pts", "sum_q_pts", "sum_ret_pts"]

NBA_TEAM_ID_TO_CODE = {
    1610612737: "ATL",
    1610612738: "BOS",
    1610612751: "BKN",
    1610612766: "CHA",
    1610612741: "CHI",
    1610612739: "CLE",
    1610612742: "DAL",
    1610612743: "DEN",
    1610612765: "DET",
    1610612744: "GSW",
    1610612745: "HOU",
    1610612754: "IND",
    1610612746: "LAC",
    1610612747: "LAL",
    1610612763: "MEM",
    1610612748: "MIA",
    1610612749: "MIL",
    1610612750: "MIN",
    1610612740: "NOP",
    1610612752: "NYK",
    1610612760: "OKC",
    1610612753: "ORL",
    1610612755: "PHI",
    1610612756: "PHX",
    1610612757: "POR",
    1610612758: "SAC",
    1610612759: "SAS",
    1610612761: "TOR",
    1610612762: "UTA",
    1610612764: "WAS",
}

CODE_ALIASES = {
    "GS": "GSW", "GSW": "GSW", "NY": "NYK", "NYK": "NYK", "NO": "NOP", "NOP": "NOP",
    "SA": "SAS", "SAS": "SAS", "UTAH": "UTA", "UTA": "UTA", "WSH": "WAS", "WAS": "WAS",
}


def canonical_code(code: Any) -> str:
    text = str(code or "").strip().upper()
    return CODE_ALIASES.get(text, text)


def _as_utc(value: Any) -> Optional[datetime]:
    if value is None or (isinstance(value, float) and math.isnan(value)):
        return None
    ts = pd.to_datetime(value, utc=True, errors="coerce")
    if pd.isna(ts):
        return None
    return ts.to_pydatetime()


def _calendar_date(value: datetime):
    return pd.Timestamp(value).tz_convert("America/New_York").date() if value.tzinfo else value.date()


class TeamHistoryState:
    """Chronological per-team Elo, last-10 margins/totals, and last game date."""

    def __init__(self) -> None:
        self.elo: dict[str, float] = {}
        self.margins: dict[str, list[float]] = {}
        self.totals: dict[str, list[float]] = {}
        self.last_date: dict[str, Any] = {}
        self.last_season: dict[str, int] = {}

    def _elo(self, code: str) -> float:
        return float(self.elo.get(code, ELO_INIT))

    def _season_id(self, game_dt: datetime) -> int:
        day = _calendar_date(game_dt)
        return int(day.year if day.month >= 10 else day.year - 1)

    def _apply_season_regression(self, code: str, game_dt: datetime) -> None:
        season = self._season_id(game_dt)
        previous = self.last_season.get(code)
        if previous is not None and season != previous and code in self.elo:
            self.elo[code] = ELO_SEASON_REGRESS * float(self.elo[code]) + ELO_SEASON_TARGET
        self.last_season[code] = season

    def _l10_mean(self, store: dict[str, list[float]], code: str, default: float = 0.0) -> float:
        values = store.get(code) or []
        if not values:
            return float(default)
        window = values[-10:]
        return float(sum(window) / len(window))

    def b2b_flag(self, code: str, game_dt: datetime) -> int:
        last = self.last_date.get(code)
        if last is None:
            return 0
        delta = (_calendar_date(game_dt) - last).days
        return 1 if delta == 1 else 0

    def snapshot_features(self, home_code: str, away_code: str, game_dt: datetime) -> dict:
        home = canonical_code(home_code)
        away = canonical_code(away_code)
        self._apply_season_regression(home, game_dt)
        self._apply_season_regression(away, game_dt)
        elo_m = (self._elo(home) - self._elo(away) + ELO_HOME_ADV) / ELO_M_SCALE
        diff_m10 = self._l10_mean(self.margins, home) - self._l10_mean(self.margins, away)
        sum_t10 = 0.5 * (
            self._l10_mean(self.totals, home, DEFAULT_T10_TOTAL)
            + self._l10_mean(self.totals, away, DEFAULT_T10_TOTAL)
        )
        b2b_h = self.b2b_flag(home, game_dt)
        b2b_a = self.b2b_flag(away, game_dt)
        return {
            "elo_m": float(elo_m),
            "diff_m10": float(diff_m10),
            "sum_t10": float(sum_t10),
            "diff_b2b": float(b2b_h - b2b_a),
            "sum_b2b": float(b2b_h + b2b_a),
        }

    def update_with_result(
        self,
        home_code: str,
        away_code: str,
        game_dt: datetime,
        home_score: float,
        away_score: float,
    ) -> None:
        home = canonical_code(home_code)
        away = canonical_code(away_code)
        self._apply_season_regression(home, game_dt)
        self._apply_season_regression(away, game_dt)
        margin = float(home_score) - float(away_score)
        total = float(home_score) + float(away_score)
        elo_h = self._elo(home)
        elo_a = self._elo(away)
        expected_home = 1.0 / (1.0 + 10 ** ((elo_a - (elo_h + ELO_HOME_ADV)) / 400.0))
        if margin > 0:
            actual_home = 1.0
        elif margin < 0:
            actual_home = 0.0
        else:
            actual_home = 0.5
        delta = ELO_K_SCALE * math.log(abs(margin) + 1.0) * (actual_home - expected_home)
        self.elo[home] = elo_h + delta
        self.elo[away] = elo_a - delta
        self.margins.setdefault(home, []).append(margin)
        self.margins.setdefault(away, []).append(-margin)
        self.totals.setdefault(home, []).append(total)
        self.totals.setdefault(away, []).append(total)
        game_day = _calendar_date(game_dt)
        self.last_date[home] = game_day
        self.last_date[away] = game_day


def build_pregame_features_from_state(
    state: TeamHistoryState,
    home_code: str,
    away_code: str,
    game_dt: datetime,
    vegas_spread: Any,
    vegas_total: Any,
    injury_feats: Optional[dict] = None,
) -> dict:
    """Compute B+ features from history strictly before this game is applied."""
    injury_feats = injury_feats or {}
    feats = state.snapshot_features(home_code, away_code, game_dt)
    for key in (
        "diff_out_gs", "diff_q_gs", "diff_ret_gs",
        "sum_out_pts", "sum_q_pts", "sum_ret_pts",
        "diff_out_pts", "diff_q_pts", "sum_out_gs", "sum_q_gs",
    ):
        feats[key] = float(injury_feats.get(key, 0.0) or 0.0)
    feats["vegas_spread"] = None if vegas_spread is None or vegas_spread == "" else float(vegas_spread)
    feats["vegas_total"] = None if vegas_total is None or vegas_total == "" else float(vegas_total)
    feats["injury_source"] = injury_feats.get("injury_source", "fallback_unavailable")
    return feats


def _csv_games(team_stats_csv: str) -> pd.DataFrame:
    if not team_stats_csv or not os.path.exists(team_stats_csv):
        return pd.DataFrame()
    cols = ["gameId", "gameDateTimeEst", "teamId", "home", "teamScore", "opponentScore", "win"]
    df = pd.read_csv(team_stats_csv, usecols=lambda c: c in cols, low_memory=False)
    if df.empty or "home" not in df.columns:
        return pd.DataFrame()
    df = df.dropna(subset=["teamScore", "opponentScore", "gameDateTimeEst", "teamId"])
    home = df[df["home"] == 1][["gameId", "gameDateTimeEst", "teamId", "teamScore"]].copy()
    away = df[df["home"] == 0][["gameId", "teamId", "teamScore"]].copy()
    merged = home.merge(away, on="gameId", suffixes=("_h", "_a"))
    merged["home_code"] = merged["teamId_h"].map(lambda x: NBA_TEAM_ID_TO_CODE.get(int(x)))
    merged["away_code"] = merged["teamId_a"].map(lambda x: NBA_TEAM_ID_TO_CODE.get(int(x)))
    merged = merged.dropna(subset=["home_code", "away_code"])
    parsed = pd.to_datetime(merged["gameDateTimeEst"].astype(str).str.slice(0, 19), errors="coerce")
    merged = merged.loc[parsed.notna()].copy()
    parsed = parsed.loc[parsed.notna()]
    if getattr(parsed.dt, "tz", None) is None:
        parsed = parsed.dt.tz_localize("America/New_York", ambiguous="NaT", nonexistent="NaT")
    game_dt = parsed.dt.tz_convert("UTC")
    out = pd.DataFrame({
        "game_dt": game_dt.to_numpy(),
        "game_date": game_dt.dt.strftime("%Y-%m-%d").to_numpy(),
        "home_code": merged["home_code"].to_numpy(),
        "away_code": merged["away_code"].to_numpy(),
        "home_score": merged["teamScore_h"].astype(float).to_numpy(),
        "away_score": merged["teamScore_a"].astype(float).to_numpy(),
        "vegas_spread": np.nan,
        "vegas_total": np.nan,
        "source": "csv",
    })
    return out.dropna(subset=["game_dt"])


def _sqlite_games(conn) -> pd.DataFrame:
    rows = conn.execute(
        """
        SELECT m.date, m.start_time, m.status, m.home_score, m.away_score,
               m.vegas_spread, m.vegas_total, h.code AS home_code, a.code AS away_code
        FROM matches m
        JOIN teams h ON h.id = m.home_team_id
        JOIN teams a ON a.id = m.away_team_id
        WHERE m.home_score IS NOT NULL AND m.away_score IS NOT NULL
          AND m.status IN ('STATUS_FINAL', 'STATUS_FINISHED', 'Final')
        ORDER BY COALESCE(m.start_time, m.date), m.id
        """
    ).fetchall()
    out = []
    for row in rows:
        item = dict(row)
        game_dt = _as_utc(item.get("start_time") or item.get("date"))
        if game_dt is None:
            continue
        out.append({
            "game_dt": game_dt,
            "game_date": str(item.get("date") or game_dt.date().isoformat())[:10],
            "home_code": canonical_code(item["home_code"]),
            "away_code": canonical_code(item["away_code"]),
            "home_score": float(item["home_score"]),
            "away_score": float(item["away_score"]),
            "vegas_spread": item.get("vegas_spread"),
            "vegas_total": item.get("vegas_total"),
            "source": "sqlite",
        })
    return pd.DataFrame(out)


def _game_record(rec) -> dict:
    game_dt = rec.game_dt.to_pydatetime() if hasattr(rec.game_dt, "to_pydatetime") else rec.game_dt
    game_date = getattr(rec, "game_date", None)
    if not game_date and game_dt is not None:
        game_date = str(game_dt.date())[:10]
    return {
        "game_dt": game_dt,
        "game_date": str(game_date or "")[:10],
        "home_code": canonical_code(getattr(rec, "home_code", "")),
        "away_code": canonical_code(getattr(rec, "away_code", "")),
        "home_score": getattr(rec, "home_score", None),
        "away_score": getattr(rec, "away_score", None),
        "vegas_spread": getattr(rec, "vegas_spread", None),
        "vegas_total": getattr(rec, "vegas_total", None),
    }


def _injury_feats_for_game(game: dict, injury_provider=None) -> dict:
    if injury_provider is None:
        return {}
    try:
        feats = injury_provider(game)
    except Exception:
        return {}
    return feats if isinstance(feats, dict) else {}


def injury_features_are_real(feats: Optional[dict]) -> bool:
    if not isinstance(feats, dict) or not feats:
        return False
    source = str(feats.get("injury_source") or "").strip()
    if source and source != "fallback_unavailable":
        return True
    for key in SPREAD_INJURY_FEATURES + OU_INJURY_FEATURES:
        try:
            if abs(float(feats.get(key) or 0.0)) > 0.0:
                return True
        except (TypeError, ValueError):
            continue
    return False


def load_pregame_training_csv(path: str = DEFAULT_PREGAME_TRAINING_CSV) -> pd.DataFrame:
    if not path or not os.path.exists(path):
        return pd.DataFrame()
    try:
        df = pd.read_csv(path)
    except Exception:
        return pd.DataFrame()
    if df is None or df.empty:
        return pd.DataFrame()
    work = df.copy()
    if "sp_close" in work.columns:
        work["vegas_spread"] = pd.to_numeric(work["sp_close"], errors="coerce")
    elif "vegas_spread" in work.columns:
        work["vegas_spread"] = pd.to_numeric(work["vegas_spread"], errors="coerce")
    if "ou_close" in work.columns:
        work["vegas_total"] = pd.to_numeric(work["ou_close"], errors="coerce")
    elif "vegas_total" in work.columns:
        work["vegas_total"] = pd.to_numeric(work["vegas_total"], errors="coerce")
    if "team_H" in work.columns:
        work["home_code"] = work["team_H"].map(canonical_code)
    if "team_A" in work.columns:
        work["away_code"] = work["team_A"].map(canonical_code)
    if "date" in work.columns:
        parsed = pd.to_datetime(work["date"], utc=True, errors="coerce")
        work["game_dt"] = parsed
        work["game_date"] = parsed.dt.strftime("%Y-%m-%d")
    for col in (
        list(F_INJ_SP) + list(F_INJ_OU) + ["actual_margin", "actual_total"]
        + SPREAD_INJURY_FEATURES + OU_INJURY_FEATURES
    ):
        if col in work.columns:
            work[col] = pd.to_numeric(work[col], errors="coerce")
    return work


def _csv_max_date(csv_df: pd.DataFrame) -> Optional[str]:
    if csv_df is None or csv_df.empty:
        return None
    if "game_date" in csv_df.columns:
        dates = csv_df["game_date"].dropna().astype(str).str.slice(0, 10)
        if not dates.empty:
            return str(dates.max())
    if "date" in csv_df.columns:
        parsed = pd.to_datetime(csv_df["date"], errors="coerce")
        if parsed.notna().any():
            return str(parsed.max().date())
    return None


def training_rows_from_history(
    history: pd.DataFrame,
    injury_provider=None,
    after_date: Optional[str] = None,
    require_real_injuries: bool = False,
) -> pd.DataFrame:
    if history is None or history.empty:
        return pd.DataFrame()
    ordered = history.sort_values(["game_dt", "home_code", "away_code"])
    state = TeamHistoryState()
    train_rows = []
    for rec in ordered.itertuples(index=False):
        game = _game_record(rec)
        game_dt = game["game_dt"]
        if game_dt is None:
            continue
        injury_feats = _injury_feats_for_game(game, injury_provider)
        feats = build_pregame_features_from_state(
            state,
            game["home_code"],
            game["away_code"],
            game_dt,
            game["vegas_spread"],
            game["vegas_total"],
            injury_feats,
        )
        spread = game["vegas_spread"]
        total = game["vegas_total"]
        has_lines = pd.notna(spread) and pd.notna(total)
        game_date = game["game_date"]
        after_ok = after_date is None or (game_date and game_date > after_date)
        real_ok = (not require_real_injuries) or injury_features_are_real(injury_feats)
        if has_lines and after_ok and real_ok:
            row = dict(feats)
            row["actual_margin"] = float(game["home_score"]) - float(game["away_score"])
            row["actual_total"] = float(game["home_score"]) + float(game["away_score"])
            row["vegas_spread"] = float(spread)
            row["vegas_total"] = float(total)
            row["game_dt"] = game_dt
            row["game_date"] = game_date
            row["home_code"] = game["home_code"]
            row["away_code"] = game["away_code"]
            train_rows.append(row)
        if game["home_score"] is not None and game["away_score"] is not None:
            state.update_with_result(
                game["home_code"], game["away_code"], game_dt, game["home_score"], game["away_score"]
            )
    return pd.DataFrame(train_rows)


def load_history_from_sqlite_and_csv(
    conn,
    team_stats_csv: str = "data/TeamStatistics.csv",
    include_training_rows: bool = True,
    injury_provider=None,
):
    """Completed games for Elo/L10 warmup plus sqlite rows that have posted lines."""
    csv_df = _csv_games(team_stats_csv)
    sql_df = _sqlite_games(conn)
    frames = [df for df in (csv_df, sql_df) if df is not None and not df.empty]
    if not frames:
        empty = pd.DataFrame()
        return empty, empty
    history = pd.concat(frames, ignore_index=True)
    history["home_code"] = history["home_code"].map(canonical_code)
    history["away_code"] = history["away_code"].map(canonical_code)
    history["game_dt"] = pd.to_datetime(history["game_dt"], utc=True)
    history = history.sort_values(["game_dt", "home_code", "away_code"]).reset_index(drop=True)
    # Prefer sqlite rows when the same game appears in both sources.
    history["_key"] = (
        history["game_dt"].dt.tz_convert("America/New_York").dt.strftime("%Y-%m-%d")
        + "|" + history["home_code"] + "|" + history["away_code"]
    )
    history = history.sort_values(["_key", "source"]).drop_duplicates("_key", keep="last")
    history = history.sort_values(["game_dt", "home_code", "away_code"]).drop(columns=["_key"]).reset_index(drop=True)

    if not include_training_rows:
        return history, pd.DataFrame()

    train_df = training_rows_from_history(history, injury_provider=injury_provider)
    return history, train_df


def replay_state_from_history(history: pd.DataFrame) -> TeamHistoryState:
    state = TeamHistoryState()
    if history is None or (isinstance(history, pd.DataFrame) and history.empty):
        return state
    if isinstance(history, pd.DataFrame):
        ordered = history.sort_values(["game_dt", "home_code", "away_code"])
        records = ordered.itertuples(index=False)
    else:
        records = history
    for rec in records:
        if isinstance(rec, dict):
            game_dt = rec.get("game_dt")
            home_code = rec.get("home_code")
            away_code = rec.get("away_code")
            home_score = rec.get("home_score")
            away_score = rec.get("away_score")
        else:
            game_dt = rec.game_dt.to_pydatetime() if hasattr(rec.game_dt, "to_pydatetime") else rec.game_dt
            home_code = rec.home_code
            away_code = rec.away_code
            home_score = rec.home_score
            away_score = rec.away_score
        if hasattr(game_dt, "to_pydatetime"):
            game_dt = game_dt.to_pydatetime()
        state.update_with_result(home_code, away_code, game_dt, home_score, away_score)
    return state


def build_state_before(completed_games, cutoff_dt) -> TeamHistoryState:
    """Replay only completed games whose tipoff is strictly before cutoff_dt."""
    cutoff = _as_utc(cutoff_dt)
    if cutoff is None:
        return TeamHistoryState()
    if completed_games is None:
        return TeamHistoryState()
    if isinstance(completed_games, pd.DataFrame):
        if completed_games.empty:
            return TeamHistoryState()
        work = completed_games.copy()
        work["game_dt"] = pd.to_datetime(work["game_dt"], utc=True, errors="coerce")
        prior = work[work["game_dt"].notna() & (work["game_dt"] < pd.Timestamp(cutoff))]
        return replay_state_from_history(prior)
    prior_rows = []
    for rec in completed_games:
        game_dt = rec.get("game_dt") if isinstance(rec, dict) else getattr(rec, "game_dt", None)
        parsed = _as_utc(game_dt)
        if parsed is None or not (parsed < cutoff):
            continue
        prior_rows.append(rec)
    if not prior_rows:
        return TeamHistoryState()
    return replay_state_from_history(pd.DataFrame(prior_rows) if isinstance(prior_rows[0], dict) else prior_rows)


def build_training_dataset(
    conn=None,
    history: Optional[pd.DataFrame] = None,
    team_stats_csv: str = "data/TeamStatistics.csv",
    pregame_csv: str = DEFAULT_PREGAME_TRAINING_CSV,
    injury_provider=None,
) -> pd.DataFrame:
    """Prefer the multi-season pre-game CSV; otherwise train from history + injuries."""
    csv_df = load_pregame_training_csv(pregame_csv)
    loaded_history = history
    if loaded_history is None and conn is not None:
        loaded_history, _unused = load_history_from_sqlite_and_csv(
            conn,
            team_stats_csv=team_stats_csv,
            include_training_rows=False,
            injury_provider=injury_provider,
        )
    if loaded_history is None:
        loaded_history = pd.DataFrame()

    if csv_df is not None and not csv_df.empty:
        train_df = csv_df.dropna(subset=["vegas_spread", "vegas_total", "actual_margin", "actual_total"]).copy()
        max_date = _csv_max_date(csv_df)
        if injury_provider is not None and loaded_history is not None and not loaded_history.empty:
            extra = training_rows_from_history(
                loaded_history,
                injury_provider=injury_provider,
                after_date=max_date,
                require_real_injuries=True,
            )
            if extra is not None and not extra.empty:
                train_df = pd.concat([train_df, extra], ignore_index=True, sort=False)
        return train_df

    return training_rows_from_history(loaded_history, injury_provider=injury_provider)


def injury_feature_coefficients(artifact: Optional[dict]) -> dict:
    result = {"spread": {}, "total": {}}
    if not artifact:
        return result
    spread_model = artifact.get("spread_model")
    if spread_model is not None:
        names = list(artifact.get("features_sp") or F_INJ_SP)
        coefs = spread_model.named_steps["ridge"].coef_
        result["spread"] = {name: float(coefs[i]) for i, name in enumerate(names)}
    total_model = artifact.get("total_model")
    if total_model is not None:
        names = list(artifact.get("features_ou") or F_INJ_OU)
        coefs = total_model.named_steps["logit"].coef_[0]
        result["total"] = {name: float(coefs[i]) for i, name in enumerate(names)}
    return result


def _feature_matrix(df: pd.DataFrame, columns: list[str]) -> np.ndarray:
    frame = df.copy()
    for col in columns:
        if col not in frame.columns:
            frame[col] = 0.0
        frame[col] = pd.to_numeric(frame[col], errors="coerce").fillna(0.0)
    return frame[columns].to_numpy(dtype=float)


def train_bplus_from_dataframe(df: pd.DataFrame) -> dict:
    artifact = {
        "model_version": MODEL_VERSION,
        "spread_model": None,
        "total_model": None,
        "features_sp": list(F_INJ_SP),
        "features_ou": list(F_INJ_OU),
        "spread_threshold": SPREAD_THRESHOLD,
        "ou_threshold": OU_THRESHOLD,
        "train_rows_sp": 0,
        "train_rows_ou": 0,
        "trained_at_utc": datetime.now(timezone.utc).isoformat(),
    }
    if df is None or df.empty:
        return artifact

    work = df.copy()
    work = work.dropna(subset=["vegas_spread", "vegas_total", "actual_margin", "actual_total"])
    if len(work) >= MIN_TRAIN_ROWS:
        y_sp = (work["actual_margin"] + work["vegas_spread"]).astype(float)
        try:
            spread_model = Pipeline([
                ("scaler", StandardScaler()),
                ("ridge", Ridge(alpha=200.0)),
            ])
            spread_model.fit(_feature_matrix(work, F_INJ_SP), y_sp)
            artifact["spread_model"] = spread_model
            artifact["train_rows_sp"] = int(len(work))
        except Exception:
            artifact["spread_model"] = None

    ou = work[work["actual_total"] != work["vegas_total"]].copy()
    if len(ou) >= MIN_TRAIN_ROWS:
        y_ou = (ou["actual_total"] > ou["vegas_total"]).astype(int)
        if y_ou.nunique() >= 2:
            try:
                total_model = Pipeline([
                    ("scaler", StandardScaler()),
                    ("logit", LogisticRegression(C=0.05, max_iter=2000)),
                ])
                total_model.fit(_feature_matrix(ou, F_INJ_OU), y_ou)
                artifact["total_model"] = total_model
                artifact["train_rows_ou"] = int(len(ou))
            except Exception:
                artifact["total_model"] = None
        else:
            artifact["train_rows_ou"] = int(len(ou))
    return artifact


def save_bplus(artifact: dict, path: str = DEFAULT_MODEL_PATH) -> None:
    directory = os.path.dirname(os.path.abspath(path)) or "."
    fd, tmp_path = tempfile.mkstemp(prefix=".model_bplus_", suffix=".pkl", dir=directory)
    os.close(fd)
    try:
        joblib.dump(artifact, tmp_path)
        os.replace(tmp_path, path)
    except Exception:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
        raise


def load_bplus(path: str = DEFAULT_MODEL_PATH) -> Optional[dict]:
    if not path or not os.path.exists(path):
        return None
    try:
        artifact = joblib.load(path)
    except Exception:
        return None
    if not isinstance(artifact, dict):
        return None
    if artifact.get("model_version") != MODEL_VERSION:
        return artifact if artifact.get("spread_model") or artifact.get("total_model") else None
    return artifact


def _spread_confidence(residual: float) -> int:
    mapped = 50.0 + min(45.0, abs(float(residual)) * 5.0)
    return int(round(min(95.0, max(50.0, mapped))))


def _ou_confidence(prob_over: float) -> int:
    raw = round(max(prob_over, 1.0 - prob_over) * 100.0)
    return int(min(95, max(50, raw)))


def predict_bplus(artifact: Optional[dict], features: dict) -> dict:
    features = features or {}
    result = {
        "spread_residual": None,
        "pred_margin": None,
        "spread_qualified": False,
        "spread_confidence": None,
        "ou_prob_over": None,
        "pred_total": None,
        "ou_qualified": False,
        "ou_confidence": None,
        "model_version": (artifact or {}).get("model_version", MODEL_VERSION),
        "injury_source": features.get("injury_source", "fallback_unavailable"),
    }
    if not artifact:
        return result
    spread_line = features.get("vegas_spread")
    total_line = features.get("vegas_total")
    spread_model = artifact.get("spread_model")
    total_model = artifact.get("total_model")
    if spread_model is not None and spread_line is not None and spread_line != "":
        try:
            row = pd.DataFrame([features])
            residual = float(spread_model.predict(_feature_matrix(row, artifact.get("features_sp") or F_INJ_SP))[0])
            result["spread_residual"] = residual
            result["pred_margin"] = -float(spread_line) + residual
            result["spread_qualified"] = abs(residual) >= float(artifact.get("spread_threshold", SPREAD_THRESHOLD))
            result["spread_confidence"] = _spread_confidence(residual)
        except Exception:
            pass
    if total_model is not None and total_line is not None and total_line != "":
        try:
            row = pd.DataFrame([features])
            proba = total_model.predict_proba(_feature_matrix(row, artifact.get("features_ou") or F_INJ_OU))[0]
            classes = list(getattr(total_model, "classes_", [0, 1]))
            if hasattr(total_model, "named_steps"):
                classes = list(total_model.named_steps["logit"].classes_)
            if 1 in classes:
                prob_over = float(proba[classes.index(1)])
            else:
                prob_over = float(proba[-1])
            result["ou_prob_over"] = prob_over
            result["pred_total"] = float(total_line) + (prob_over - 0.5) * 14.0
            result["ou_qualified"] = max(prob_over, 1.0 - prob_over) >= float(artifact.get("ou_threshold", OU_THRESHOLD))
            result["ou_confidence"] = _ou_confidence(prob_over)
        except Exception:
            pass
    return result


def train_and_save_bplus(
    conn=None,
    team_stats_csv: str = "data/TeamStatistics.csv",
    path: str = DEFAULT_MODEL_PATH,
    pregame_csv: str = DEFAULT_PREGAME_TRAINING_CSV,
    injury_provider=None,
    history: Optional[pd.DataFrame] = None,
) -> Optional[dict]:
    close_conn = False
    csv_present = bool(pregame_csv) and os.path.exists(pregame_csv)
    needs_sqlite = history is None and (not csv_present or injury_provider is not None)
    if conn is None and needs_sqlite:
        import sqlite_store
        conn = sqlite_store.connect()
        close_conn = True
    try:
        train_df = build_training_dataset(
            conn=conn,
            history=history,
            team_stats_csv=team_stats_csv,
            pregame_csv=pregame_csv,
            injury_provider=injury_provider,
        )
        artifact = train_bplus_from_dataframe(train_df)
        if artifact.get("spread_model") is None and artifact.get("total_model") is None:
            return artifact
        save_bplus(artifact, path)
        return artifact
    finally:
        if close_conn:
            conn.close()
