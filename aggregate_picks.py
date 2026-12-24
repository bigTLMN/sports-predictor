import json
import pandas as pd
import joblib
import os
import numpy as np
from datetime import datetime, timedelta, timezone
from typing import Optional, Tuple
import sqlite_store
import insight_writer
import pipeline_rules
from nba_schedule_features import b2b_before_game, load_schedule_for_b2b

try:
    import bplus_model
except Exception:
    bplus_model = None

try:
    import nba_injury_report
except Exception:
    nba_injury_report = None

# ==========================================
# 設定：只預測未來 1 天 (配合 CI/CD 每日執行)
# ==========================================
PREDICT_DAYS = 1 

# 🕵️‍♂️ 上帝模式
CHEAT_MODE = os.getenv("CHEAT_MODE", "false").lower() == "true"

# 政策 B（靜態門檻）：受讓且 |主隊讓分線|≥門檻時不發佈讓分建議。
# 訓練端只有「實際分差」沒有歷史盤口時，無法用 tune_model 的 MAE 直接等價優化「大受讓蓋盤」；
# 若你相信目前讓分模型 + MARGIN_SHRINK_WEIGHT 已足夠，可關閉此門檻改完全交由模型：
#   SPREAD_POLICY_B_DISABLE=true
# 門檻可調：SPREAD_POLICY_B_MIN_ABS_LINE=12（預設），與 scripts/simulate_spread_policies 政策 B 對齊。
SPREAD_POLICY_B_DISABLE = os.getenv("SPREAD_POLICY_B_DISABLE", "false").lower() == "true"
SPREAD_POLICY_B_MIN_ABS_LINE = float(os.getenv("SPREAD_POLICY_B_MIN_ABS_LINE", "12.0"))

# 推論時將模型 home margin 向盤口隱含 home margin 拉近：pred = (1-w)*raw + w*(-vegas_spread)
MARGIN_SHRINK_WEIGHT = float(os.getenv("MARGIN_SHRINK_WEIGHT", "0.2"))


def _is_recommended_underdog(vegas_spread: float, rec_id: int, home_team_id: int) -> bool:
    """vegas_spread 為主隊視角（負=主隊讓分），判斷推薦隊是否為受讓方。"""
    if rec_id == home_team_id:
        return vegas_spread > 0
    return vegas_spread < 0

print(f"📂 正在載入 V8.0 AI 模型... (Cheat Mode: {CHEAT_MODE})")
if SPREAD_POLICY_B_DISABLE:
    print("   ⚙️ SPREAD_POLICY_B_DISABLE=true — 已關閉「大受讓」靜態門檻，讓分建議完全由模型輸出決定。")
else:
    print(
        f"   ⚙️ 政策 B：受讓且 |line|≥{SPREAD_POLICY_B_MIN_ABS_LINE:g} 時不發佈讓分（設 SPREAD_POLICY_B_DISABLE=true 可關閉）"
    )
try:
    model_win = joblib.load('model_win.pkl')
    model_spread = joblib.load('model_spread.pkl')
    model_total = joblib.load('model_total.pkl')
    features_spread = joblib.load('features_spread.pkl')
    features_total = joblib.load('features_total.pkl')
    
    # 嘗試載入窗口設定，確保與訓練時一致
    try:
        ROLLING_WINDOWS = joblib.load('rolling_config.pkl')
        print(f"   ⚙️ 載入動態窗口設定: {ROLLING_WINDOWS}")
    except:
        ROLLING_WINDOWS = [5, 10, 30] # 預設值
        print(f"   ⚠️ 未找到 rolling_config.pkl，使用預設窗口: {ROLLING_WINDOWS}")

except Exception as e:
    print(f"❌ 模型載入失敗: {e}")
    exit()

# 基礎欄位 (Raw Stats) - 對應訓練時的 BASE_STATS_COLS
BASE_STATS_COLS = [
    'fieldGoalsPercentage', 'threePointersPercentage', 'freeThrowsPercentage',
    'reboundsTotal', 'assists', 'steals', 'blocks', 'turnovers', 
    'plusMinusPoints', 'pointsInThePaint', 'teamScore', 
    'eFG_Percentage', 'TS_Percentage', 'RestDays'
]

# ==========================================
# 🧠 AI 洞察生成核心 (Insight Generator) — 英／繁雙語
# ==========================================
# 特徵欄位需與模型 rolling_5_* 一致；顯示名稱分英文、繁中
_FEATURE_ROWS = [
    ("diff_rolling_5_fieldGoalsPercentage", "Shooting Efficiency (L5)", "投籃效率（近5場）"),
    ("diff_rolling_5_threePointersPercentage", "3-Point Shooting (L5)", "三分投射（近5場）"),
    ("diff_rolling_5_freeThrowsPercentage", "Free Throw Reliability (L5)", "罰球穩定度（近5場）"),
    ("diff_rolling_5_reboundsTotal", "Rebounding Presence (L5)", "籃板影響力（近5場）"),
    ("diff_rolling_5_assists", "Ball Movement (L5)", "傳導與助攻（近5場）"),
    ("diff_rolling_5_steals", "Defensive Pressure (L5)", "防守壓迫（近5場）"),
    ("diff_rolling_5_blocks", "Rim Protection (L5)", "護框阻攻（近5場）"),
    ("diff_rolling_5_turnovers", "Ball Security (L5)", "失誤控制（近5場）"),
    ("diff_rolling_5_plusMinusPoints", "Net Rating Trend (L5)", "正負值趨勢（近5場）"),
    ("diff_rolling_5_pointsInThePaint", "Paint Scoring (L5)", "禁區得分（近5場）"),
    ("diff_rolling_5_win_rate", "Winning Momentum (L5)", "勝率動能（近5場）"),
]


def _score_for_col(row, col: str, is_home_pick: bool) -> Optional[float]:
    if col not in row.index:
        return None
    val = row[col]
    if "turnovers" in col:
        return -val if is_home_pick else val
    return val if is_home_pick else -val


def _intensity_en(score: float) -> str:
    if score > 10:
        return "dominant"
    if score > 5:
        return "significant"
    return "slight"


def _intensity_zh(score: float) -> str:
    if score > 10:
        return "強烈"
    if score > 5:
        return "明顯"
    return "輕微"


def generate_insight_bilingual(rec_code, opp_code, is_home_pick, features_df) -> Tuple[str, str]:
    """
    回傳 (英文全文, 繁中全文)。供 analysis_content / analysis_content_zh 寫入。
    """
    empty_en = "Analysis unavailable based on current data."
    empty_zh = "目前資料不足，無法產出分析。"
    if features_df.empty:
        return empty_en, empty_zh

    row = features_df.iloc[0]
    scored = []
    for col, name_en, name_zh in _FEATURE_ROWS:
        s = _score_for_col(row, col, is_home_pick)
        if s is None:
            continue
        scored.append((col, name_en, name_zh, float(s)))

    top = sorted(scored, key=lambda x: x[3], reverse=True)[:3]

    intro_en = f"Our AI model identifies a statistical edge for {rec_code} over {opp_code}."
    intro_zh = f"AI 模型指出：{rec_code} 相對 {opp_code}，在近期統計指標上較占優勢。"

    bullets_en, bullets_zh = [], []
    for _col, name_en, name_zh, score in top:
        ie, izh = _intensity_en(score), _intensity_zh(score)
        bullets_en.append(f"• **{name_en}**: Shows a {ie} advantage in recent form.")
        bullets_zh.append(f"• **{name_zh}**：近 5 場呈現「{izh}」優勢。")

    if top:
        summary_en = (
            f"Comparing the recent 5-game trends, {rec_code}'s performance in {top[0][1]} "
            f"is a key indicator for this matchup."
        )
        summary_zh = (
            f"綜合近 5 場走勢，{rec_code} 在「{top[0][2]}」上的表現是本場關鍵指標。"
        )
    else:
        summary_en = "Data analysis suggests a close matchup based on recent performance."
        summary_zh = "數據顯示雙方近況接近，賽事可能較為拉鋸。"

    full_en = intro_en + "\n\n" + "\n".join(bullets_en) + "\n\n" + summary_en
    full_zh = intro_zh + "\n\n" + "\n".join(bullets_zh) + "\n\n" + summary_zh
    return full_en, full_zh


def generate_insight(rec_code, opp_code, is_home_pick, features_df):
    """向後相容：僅英文。"""
    en, _zh = generate_insight_bilingual(rec_code, opp_code, is_home_pick, features_df)
    return en

def get_latest_stats():
    print("🔄 [V8.0] 從 CSV 讀取並計算多重窗口統計...")
    try:
        # 1. 讀取 CSV
        req_cols = [
            'teamId', 'gameDateTimeEst', 'win', 'teamScore', 
            'fieldGoalsMade', 'fieldGoalsAttempted', 'threePointersMade', 
            'freeThrowsAttempted',
            'fieldGoalsPercentage', 'threePointersPercentage', 'freeThrowsPercentage',
            'reboundsTotal', 'assists', 'steals', 'blocks', 'turnovers', 
            'plusMinusPoints', 'pointsInThePaint'
        ]
        
        # 使用 lambda 避免欄位不存在報錯
        df = pd.read_csv('data/TeamStatistics.csv', usecols=lambda c: c in req_cols, low_memory=False)
        
        # 2. 日期處理
        df['gameDateTimeEst'] = df['gameDateTimeEst'].astype(str).str.slice(0, 10)
        df['gameDateTimeEst'] = pd.to_datetime(df['gameDateTimeEst'], utc=True, errors='coerce')
        if df['gameDateTimeEst'].isnull().any():
            df = df.dropna(subset=['gameDateTimeEst'])

        # 3. 排序
        df = df.sort_values(['teamId', 'gameDateTimeEst'])
        
        # 4. 特徵工程 (與 Train 保持一致)
        df['threePointersMade'] = df['threePointersMade'].fillna(0)
        df['fieldGoalsAttempted'] = df['fieldGoalsAttempted'].replace(0, np.nan)
        
        df['eFG_Percentage'] = (df['fieldGoalsMade'] + 0.5 * df['threePointersMade']) / df['fieldGoalsAttempted']
        df['TS_Percentage'] = df['teamScore'] / (2 * (df['fieldGoalsAttempted'] + 0.44 * df['freeThrowsAttempted']))
        df['eFG_Percentage'] = df['eFG_Percentage'].fillna(0)
        df['TS_Percentage'] = df['TS_Percentage'].fillna(0)

        df['prev_game_date'] = df.groupby('teamId')['gameDateTimeEst'].shift(1)
        df['RestDays'] = (df['gameDateTimeEst'] - df['prev_game_date']).dt.days
        df['RestDays'] = df['RestDays'].fillna(3).clip(upper=7)
        
        # 數值化勝負 (重要：先移除空值再轉換，避免報錯)
        if df['win'].isnull().any():
            df = df.dropna(subset=['win'])
        df['win_numeric'] = df['win'].astype(int)
        
        # 5. 多重滾動平均計算 (的核心變動)
        cols_to_roll = [c for c in BASE_STATS_COLS if c in df.columns and c != 'RestDays']
        cols_to_roll.append('RestDays')

        rolled_dfs = []
        for w in ROLLING_WINDOWS:
            # 統計數據平均
            r_stats = df.groupby('teamId', group_keys=False)[cols_to_roll].apply(
                lambda x: x.rolling(w, min_periods=1).mean()
            )
            r_stats.columns = [f'rolling_{w}_{c}' for c in r_stats.columns]
            
            # 勝率平均
            r_win = df.groupby('teamId', group_keys=False)['win_numeric'].apply(
                lambda x: x.rolling(w, min_periods=1).mean()
            )
            r_stats[f'rolling_{w}_win_rate'] = r_win
            
            rolled_dfs.append(r_stats)
            
        df = pd.concat([df] + rolled_dfs, axis=1)
        
        # 取出每支球隊的「最後一筆」數據
        last = df.groupby('teamId').tail(1)
        
        # 只保留 rolling_ 開頭的欄位
        keep_cols = [c for c in df.columns if 'rolling_' in c]
        
        result = {}
        for _, r in last.iterrows():
            result[int(r['teamId'])] = {c: r[c] for c in keep_cols}
            
        return result
        
    except Exception as e:
        print(f"❌ 讀取 TeamStatistics 失敗: {e}")
        return {}

def upcoming_matches(conn, start_iso, end_iso):
    """Date-range candidate lookup. Callers still apply lock/status filters."""
    rows = conn.execute(
        """
        SELECT m.*, h.code AS home_code, h.nba_team_id AS home_nba,
               a.code AS away_code, a.nba_team_id AS away_nba
        FROM matches m
        JOIN teams h ON h.id = m.home_team_id
        JOIN teams a ON a.id = m.away_team_id
        WHERE m.date >= ? AND m.date < ?
        ORDER BY m.date
        """,
        (start_iso, end_iso),
    ).fetchall()
    matches = []
    for row in rows:
        item = dict(row)
        item["home_team"] = {"code": row["home_code"], "nba_team_id": row["home_nba"]}
        item["away_team"] = {"code": row["away_code"], "nba_team_id": row["away_nba"]}
        matches.append(item)
    return matches


def prepare_features(h_id, a_id, stats, b2b_h=0, b2b_a=0):
    if h_id not in stats or a_id not in stats: return None, None, None
    h, a = stats[h_id], stats[a_id]
    
    row = {'is_home': 1}
    
    # 自動計算所有 available 的 diff 和 sum
    for key in h.keys():
        if key in a:
            row[f"diff_{key}"] = h[key] - a[key]
            row[f"sum_{key}"] = h[key] + a[key]

    row["diff_b2b"] = float(b2b_h) - float(b2b_a)
    row["sum_b2b"] = float(b2b_h) + float(b2b_a)
        
    df = pd.DataFrame([row])
    
    # 補齊特徵欄位 (Alignment)
    for c in features_spread: 
        if c not in df.columns: df[c] = 0
    for c in features_total: 
        if c not in df.columns: df[c] = 0
    
    # 回傳：Spread特徵, Total特徵, 原始Diff
    return df[features_spread], df[features_total], df

def _load_bplus_runtime(conn):
    """Load B+ artifact and strict < t history. Failures return empty runtime."""
    runtime = {"artifact": None, "history": None, "state": None, "player_stats": {}}
    if bplus_model is None:
        return runtime
    try:
        runtime["artifact"] = bplus_model.load_bplus("model_bplus.pkl")
    except Exception as e:
        print(f"⚠️ B+ model load failed ({e}); using legacy spread/total models.")
        runtime["artifact"] = None
    try:
        history, _train = bplus_model.load_history_from_sqlite_and_csv(
            conn, include_training_rows=False
        )
        runtime["history"] = history
    except Exception as e:
        print(f"⚠️ B+ history load failed ({e}); injury/Elo features default to warmup zeros.")
        runtime["history"] = pd.DataFrame()
    if nba_injury_report is not None:
        try:
            nba_injury_report.clear_report_cache()
        except Exception:
            pass
        try:
            runtime["player_stats"] = nba_injury_report.load_player_stats()
        except Exception:
            runtime["player_stats"] = {}
    return runtime


def _parse_pick_facts(raw):
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str) and raw.strip():
        try:
            parsed = json.loads(raw)
        except ValueError:
            return None
        return parsed if isinstance(parsed, dict) else None
    return None


def _out_players_for_team(out_players, team_code):
    if not isinstance(out_players, dict) or not team_code:
        return []
    target = str(team_code).strip().upper()
    if nba_injury_report is not None:
        target = nba_injury_report.canonical_team_code(team_code) or target
    names = []
    for key, value in out_players.items():
        key_code = str(key).strip().upper()
        if nba_injury_report is not None:
            key_code = nba_injury_report.canonical_team_code(key) or key_code
        if key_code != target and str(key).strip().upper() != str(team_code).strip().upper():
            continue
        if isinstance(value, dict):
            names.extend(str(item) for item in value.keys())
        elif isinstance(value, (list, tuple, set)):
            names.extend(str(item) for item in value)
        elif value:
            names.append(str(value))
    return names


def _coerce_utc(value):
    if value in (None, ""):
        return None
    if isinstance(value, datetime):
        return pipeline_rules.ensure_utc(value)
    if hasattr(value, "to_pydatetime"):
        try:
            return pipeline_rules.ensure_utc(value.to_pydatetime())
        except Exception:
            return None
    return pipeline_rules.parse_utc(value)


def _row_value(row, key, index):
    if hasattr(row, "keys"):
        return row[key]
    return row[index]


def _match_table_columns(conn):
    try:
        rows = conn.execute("PRAGMA table_info(matches)").fetchall()
    except Exception:
        return set()
    names = set()
    for row in rows:
        if hasattr(row, "keys"):
            names.add(row["name"])
        else:
            names.add(row[1])
    return names


def _is_date_only(value):
    text = str(value or "").strip()
    if len(text) != 10:
        return False
    try:
        datetime.strptime(text, "%Y-%m-%d")
    except ValueError:
        return False
    return True


def _same_match_id(row_id, match_id):
    if match_id is None or row_id is None:
        return False
    try:
        return int(row_id) == int(match_id)
    except (TypeError, ValueError):
        return str(row_id) == str(match_id)


def _load_prior_out_records(conn, home_code, away_code, match_time, match_id=None):
    """Load each team's prior Out list and the earlier game time it came from."""
    prior = {str(home_code): [], str(away_code): []}
    prior_times = {str(home_code): None, str(away_code): None}
    if conn is None or not match_time:
        return prior, prior_times
    cutoff_utc = _coerce_utc(match_time)
    if cutoff_utc is None:
        return prior, prior_times
    columns = _match_table_columns(conn)
    start_time_select = "m.start_time" if "start_time" in columns else "NULL AS start_time"
    try:
        rows = conn.execute(
            f"""
            SELECT p.analysis_facts, m.id, {start_time_select}, m.date,
                   h.code AS home_code, a.code AS away_code
            FROM matches m
            JOIN teams h ON h.id = m.home_team_id
            JOIN teams a ON a.id = m.away_team_id
            JOIN aggregated_picks p ON p.match_id = m.id
            WHERE p.analysis_facts IS NOT NULL
            """
        ).fetchall()
    except Exception:
        rows = []

    wanted = {str(code) for code in (home_code, away_code) if code}
    best = {}
    for row in rows:
        row_id = _row_value(row, "id", 1)
        if _same_match_id(row_id, match_id):
            continue
        start_time = _row_value(row, "start_time", 2)
        date = _row_value(row, "date", 3)
        chosen = start_time or date
        if _is_date_only(chosen):
            row_date = datetime.strptime(str(chosen).strip(), "%Y-%m-%d").date()
            if row_date >= cutoff_utc.date():
                continue
        row_dt = _coerce_utc(chosen)
        if row_dt is None or not (row_dt < cutoff_utc):
            continue
        home = str(_row_value(row, "home_code", 4) or "")
        away = str(_row_value(row, "away_code", 5) or "")
        facts = _parse_pick_facts(_row_value(row, "analysis_facts", 0))
        bplus = facts.get("bplus") if isinstance(facts, dict) else None
        if not isinstance(bplus, dict) or bplus.get("injury_source") != "nba_official_pdf":
            continue
        out_players = bplus.get("out_players")
        prior_time = start_time or date
        for code in (home, away):
            if code not in wanted:
                continue
            current = best.get(code)
            if current is None or row_dt > current[0]:
                best[code] = (row_dt, _out_players_for_team(out_players, code), prior_time)

    for code in wanted:
        chosen = best.get(code)
        if chosen is None:
            continue
        prior[code] = chosen[1]
        prior_times[code] = chosen[2]
    return prior, prior_times


def _load_prior_out_players(conn, home_code, away_code, match_time, match_id=None):
    """Load each team's Out/Doubtful list from its most recent earlier pick."""
    prior, _prior_times = _load_prior_out_records(
        conn, home_code, away_code, match_time, match_id=match_id
    )
    return prior


def _batch_record_for_team(batch_out_players, team_code):
    if not batch_out_players or not team_code:
        return None
    key = str(team_code)
    if key in batch_out_players:
        return batch_out_players[key]
    if nba_injury_report is not None:
        canon = nba_injury_report.canonical_team_code(team_code)
        if canon and canon in batch_out_players:
            return batch_out_players[canon]
        target = canon or key.strip().upper()
        for stored, record in batch_out_players.items():
            stored_code = nba_injury_report.canonical_team_code(stored) or str(stored).strip().upper()
            if stored_code == target:
                return record
    return None


def _merge_batch_prior_out_players(
    prior, prior_times, batch_out_players, home_code, away_code, match_time
):
    """Prefer in-batch official outs when they are newer than the SQLite prior."""
    merged = dict(prior or {})
    match_dt = _coerce_utc(match_time)
    if match_dt is None or not batch_out_players:
        return merged
    times = prior_times if isinstance(prior_times, dict) else {}
    for code in (home_code, away_code):
        if not code:
            continue
        record = _batch_record_for_team(batch_out_players, code)
        if not record:
            continue
        game_dt, names = record
        game_dt = _coerce_utc(game_dt)
        if game_dt is None or not (game_dt < match_dt):
            continue
        db_dt = _coerce_utc(times.get(str(code)))
        if db_dt is None or game_dt >= db_dt:
            merged[str(code)] = list(names or [])
    return merged


def _remember_batch_out_players(
    batch_out_players, home_code, away_code, match_time, injury_source, injury_feats
):
    if batch_out_players is None or injury_source != "nba_official_pdf":
        return
    if _is_date_only(match_time):
        return
    match_dt = _coerce_utc(match_time)
    if match_dt is None:
        return
    current = _current_out_players(injury_feats, home_code, away_code)
    if home_code:
        batch_out_players[str(home_code)] = (match_dt, list(current.get(str(home_code)) or []))
    if away_code:
        batch_out_players[str(away_code)] = (match_dt, list(current.get(str(away_code)) or []))


def _current_out_players(injury_feats, home_code, away_code):
    feats = injury_feats if isinstance(injury_feats, dict) else {}
    return {
        str(home_code): list(feats.get("home_out_players") or []),
        str(away_code): list(feats.get("away_out_players") or []),
    }


def _has_valid_out_players(out_players):
    if not isinstance(out_players, dict) or not out_players:
        return False
    for value in out_players.values():
        names = []
        if isinstance(value, dict):
            names = list(value.keys())
        elif isinstance(value, (list, tuple, set)):
            names = list(value)
        elif value:
            names = [value]
        if any(str(name).strip() for name in names):
            return True
    return False


def _saved_official_bplus(conn, match_id):
    """Return saved official B+ injury facts for this match, if still usable."""
    if conn is None or match_id is None:
        return None
    try:
        row = conn.execute(
            "SELECT analysis_facts FROM aggregated_picks WHERE match_id=?",
            (match_id,),
        ).fetchone()
    except Exception:
        return None
    if not row:
        return None
    facts = _parse_pick_facts(_row_value(row, "analysis_facts", 0))
    bplus = facts.get("bplus") if isinstance(facts, dict) else None
    if not isinstance(bplus, dict) or bplus.get("injury_source") != "nba_official_pdf":
        return None
    out_players = bplus.get("out_players")
    if not _has_valid_out_players(out_players):
        return None
    return {
        "injury_source": "nba_official_pdf",
        "out_players": out_players,
    }


def _preserve_saved_official_injury(conn, match, injury_source, injury_feats):
    """Keep a prior official PDF result when the current fetch is unavailable."""
    if injury_source != "fallback_unavailable":
        return injury_source, injury_feats, None
    saved = _saved_official_bplus(conn, match.get("id") if isinstance(match, dict) else None)
    if saved is None:
        return injury_source, injury_feats, None
    home_code = ((match.get("home_team") or {}).get("code") if isinstance(match, dict) else None)
    away_code = ((match.get("away_team") or {}).get("code") if isinstance(match, dict) else None)
    feats = dict(injury_feats) if isinstance(injury_feats, dict) else {}
    feats["injury_source"] = "nba_official_pdf"
    feats["home_out_players"] = _out_players_for_team(saved["out_players"], home_code)
    feats["away_out_players"] = _out_players_for_team(saved["out_players"], away_code)
    return "nba_official_pdf", feats, saved["out_players"]


def _bplus_injury_features(
    match, home_code, away_code, as_of, player_stats=None, conn=None, prior_out_players=None
):
    if nba_injury_report is None:
        return {"injury_source": "fallback_unavailable"}
    try:
        tip = pipeline_rules.parse_utc(match.get("start_time")) or pipeline_rules.parse_utc(match.get("date"))
        if tip is None:
            return {"injury_source": "fallback_unavailable"}
        stats = player_stats
        if stats is None:
            try:
                stats = nba_injury_report.load_player_stats()
            except Exception:
                stats = {}
        if prior_out_players is None:
            prior_out_players = _load_prior_out_players(
                conn,
                home_code,
                away_code,
                match.get("start_time") or match.get("date"),
                match_id=match.get("id"),
            )
        return nba_injury_report.get_pregame_injuries(
            tip,
            home_code,
            away_code,
            as_of_utc=as_of,
            player_stats=stats,
            prior_out_players=prior_out_players,
        )
    except Exception:
        return {"injury_source": "fallback_unavailable"}


def _attach_bplus_facts(analysis_facts, meta):
    facts = analysis_facts if isinstance(analysis_facts, dict) else {}
    facts = dict(facts)
    facts["bplus"] = meta
    return facts


EMPTY_LEAGUE_PROFILE = {"teams": 0, "avg": {}, "rank": {}}


def league_profile_for_match(team_logs, match_date, cache=None):
    """League ranks as of this match's date. A failure stays local to the match."""
    if cache is not None and match_date in cache:
        return cache[match_date]
    try:
        profile = insight_writer.league_context(team_logs, as_of_date=match_date)
    except Exception as e:
        print(f"⚠️ League profile failed for {match_date} ({e}); omitting league ranks.")
        profile = dict(EMPTY_LEAGUE_PROFILE)
    if not isinstance(profile, dict):
        profile = dict(EMPTY_LEAGUE_PROFILE)
    if cache is not None:
        cache[match_date] = profile
    return profile


def run():
    conn = sqlite_store.connect()
    stats = get_latest_stats()
    if not stats: return
    bplus_runtime = _load_bplus_runtime(conn)

    try:
        sched_df = load_schedule_for_b2b()
    except Exception as e:
        print(f"⚠️ B2B schedule load failed ({e}); diff_b2b/sum_b2b default to 0.")
        sched_df = pd.DataFrame(columns=["teamId", "gameDateTimeEst"])

    try:
        team_logs = insight_writer.load_team_logs()
    except Exception as e:
        print(f"⚠️ Team log load failed ({e}); analysis falls back to season form only.")
        team_logs = pd.DataFrame()

    now = datetime.now(timezone.utc)
    today_iso = now.strftime("%Y-%m-%d")
    try:
        league_ctx = {
            "effects": insight_writer.historical_effects(team_logs, before_date=today_iso),
            "season": insight_writer.season_ranks(conn, today_iso),
            "sigmas": insight_writer.line_sigmas(conn, today_iso),
        }
        base_record = insight_writer.model_record(conn, today_iso)
    except Exception as e:
        print(f"⚠️ League context failed ({e}); analysis omits league ranks.")
        league_ctx, base_record = {}, {}
    league_profile_cache = {}
    start_date, end_date = pipeline_rules.candidate_date_bounds(now, PREDICT_DAYS)
    lock_mins = pipeline_rules.lock_minutes()

    print(f"📅 抓取賽程範圍: {start_date} 至 {end_date}（鎖盤 {lock_mins} 分鐘）")

    matches = upcoming_matches(conn, start_date, end_date)

    if not matches:
        print("📭 無比賽。")
        return

    print(f"🤖 準備掃描 {len(matches)} 場比賽...")
    picks = []
    batch_out_players = {}
    
    for m in matches:
        try:
            # 狀態檢查：已完賽／進行中不更新。鎖盤：開賽前 LOCK_MINUTES 起凍結。
            finished_statuses = ['STATUS_FINAL', 'STATUS_FINISHED', 'Final', 'STATUS_IN_PROGRESS']
            is_finished = m.get('status') in finished_statuses
            
            if is_finished and not CHEAT_MODE:
                continue
            if not pipeline_rules.is_before_lock(m, now, lock_mins):
                continue

            h_id = int(m['home_team']['nba_team_id'])
            a_id = int(m['away_team']['nba_team_id'])

            match_time = pd.to_datetime(m["date"], utc=True, errors="coerce")
            if pd.isna(match_time):
                match_time = pd.Timestamp(datetime.utcnow(), tz="UTC")
            bh = b2b_before_game(sched_df, h_id, match_time)
            ba = b2b_before_game(sched_df, a_id, match_time)

            X_spr, X_tot, raw_df = prepare_features(h_id, a_id, stats, bh, ba)
            if X_spr is None: continue

            # AI 預測（讓分模型輸出為 home 視角淨勝分）
            pred_margin = float(model_spread.predict(X_spr)[0])
            raw_pred_margin = pred_margin
            pred_total = float(model_total.predict(X_tot)[0])

            # 莊家盤口
            raw_vegas_spread = m.get("vegas_spread")
            vegas_total = m.get("vegas_total")

            spread_source = "legacy"
            total_source = "legacy"
            injury_source = "fallback_unavailable"
            injury_feats = {}
            bplus_pred = None
            artifact = bplus_runtime.get("artifact")
            history = bplus_runtime.get("history")
            if artifact and history is not None and bplus_model is not None:
                try:
                    home_code = m["home_team"]["code"]
                    away_code = m["away_team"]["code"]
                    prior_match_time = m.get("start_time") or m.get("date")
                    prior_out_players, prior_times = _load_prior_out_records(
                        conn, home_code, away_code, prior_match_time, match_id=m.get("id")
                    )
                    prior_out_players = _merge_batch_prior_out_players(
                        prior_out_players,
                        prior_times,
                        batch_out_players,
                        home_code,
                        away_code,
                        prior_match_time,
                    )
                    injury_feats = _bplus_injury_features(
                        m, home_code, away_code, now,
                        player_stats=bplus_runtime.get("player_stats"),
                        conn=conn,
                        prior_out_players=prior_out_players,
                    )
                    injury_source = injury_feats.get("injury_source", "fallback_unavailable")
                    _remember_batch_out_players(
                        batch_out_players,
                        home_code,
                        away_code,
                        prior_match_time,
                        injury_source,
                        injury_feats,
                    )
                    game_dt = pipeline_rules.parse_utc(m.get("start_time")) or match_time.to_pydatetime()
                    state = bplus_model.build_state_before(history, game_dt)
                    features = bplus_model.build_pregame_features_from_state(
                        state,
                        m["home_team"]["code"],
                        m["away_team"]["code"],
                        game_dt,
                        pipeline_rules.real_line(raw_vegas_spread),
                        pipeline_rules.real_line(vegas_total),
                        injury_feats,
                    )
                    bplus_pred = bplus_model.predict_bplus(artifact, features)
                except Exception as e:
                    print(f"⚠️ B+ inference failed for match {m['id']} ({e}); using legacy models.")
                    bplus_pred = None

            if bplus_pred and bplus_pred.get("pred_margin") is not None:
                pred_margin = float(bplus_pred["pred_margin"])
                raw_pred_margin = pred_margin
                spread_source = "bplus"
            else:
                # 盤口 shrinkage：僅在有有效讓分時拉近模型與市場
                shrink_spread = pipeline_rules.real_line(raw_vegas_spread)
                if (
                    shrink_spread is not None
                    and MARGIN_SHRINK_WEIGHT > 0.0
                    and abs(shrink_spread) > 1e-6
                ):
                    market_home_margin = -float(shrink_spread)
                    w = MARGIN_SHRINK_WEIGHT
                    pred_margin = (1.0 - w) * pred_margin + w * market_home_margin

            if bplus_pred and bplus_pred.get("pred_total") is not None:
                pred_total = float(bplus_pred["pred_total"])
                total_source = "bplus"

            spread_line = pipeline_rules.real_line(raw_vegas_spread)
            total_fields = pipeline_rules.total_pick_fields(vegas_total, pred_total)
            total_is_default = total_fields["ou_line"] is None
            insight_total = total_fields["vegas_total"]

            # 邏輯核心：缺真實讓分盤口時不選邊；0.0 平盤仍是有效盤口。
            cutoff = (spread_line * -1) if spread_line is not None else 0.0
            if pred_margin > cutoff: 
                rec_id = m['home_team_id']
                rec_code = m['home_team']['code']
                opp_code = m['away_team']['code']
                diff = abs(pred_margin - cutoff)
            else:
                rec_id = m['away_team_id']
                rec_code = m['away_team']['code']
                opp_code = m['home_team']['code']
                diff = abs(pred_margin - cutoff)

            conf = min(50 + int(diff * 4), 95)
            if spread_source == "bplus" and bplus_pred and bplus_pred.get("spread_confidence") is not None:
                conf = int(bplus_pred["spread_confidence"])
            ou_pick = total_fields["ou_pick"]
            ou_conf = total_fields["ou_confidence"]
            if total_source == "bplus" and bplus_pred and bplus_pred.get("ou_confidence") is not None:
                ou_conf = int(bplus_pred["ou_confidence"])

            spread_fields = pipeline_rules.spread_pick_fields(
                raw_spread=raw_vegas_spread,
                pred_margin=pred_margin,
                home_team_id=m["home_team_id"],
                away_team_id=m["away_team_id"],
                spread_confidence=conf,
                ou_confidence=ou_conf,
                policy_b_disable=SPREAD_POLICY_B_DISABLE,
                policy_b_min_abs_line=SPREAD_POLICY_B_MIN_ABS_LINE,
            )
            withhold_spread = bool(spread_fields["withhold_spread"])
            vs = spread_fields["vegas_spread"]

            is_rec_home = (rec_id == m['home_team_id'])
            my_proj_margin = pred_margin if is_rec_home else -pred_margin

            # 生成 AI 分析文案（英／繁）：以本季戰績、技術統計、盤口與模型數字寫成研究式判讀
            opp_id = m['away_team_id'] if is_rec_home else m['home_team_id']
            rec_nba = h_id if is_rec_home else a_id
            opp_nba = a_id if is_rec_home else h_id
            match_date = str(m["date"])[:10]
            try:
                rec_form = insight_writer.season_form(conn, rec_id, match_date)
                opp_form = insight_writer.season_form(conn, opp_id, match_date)
                record = {}
                if base_record:
                    record = {
                        "spread": base_record["spread"], "total": base_record["total"],
                        "spread_at_conf": base_record["tally"](base_record["_spread"], conf),
                    }
                profile = league_profile_for_match(team_logs, match_date, league_profile_cache)
                analysis_text_en, analysis_text_zh, analysis_facts = insight_writer.build_insight({
                    "match_id": m["id"], "date": match_date,
                    "rec_code": rec_code, "opp_code": opp_code,
                    "rec_nba": rec_nba, "opp_nba": opp_nba,
                    "rec_db_id": rec_id, "opp_db_id": opp_id,
                    "league": dict(league_ctx, profile=profile, record=record),
                    "rec_is_home": is_rec_home, "home_code": m['home_team']['code'],
                    "vegas_spread": spread_line, "vegas_total": insight_total,
                    "total_is_default": total_is_default,
                    "pred_margin_rec": my_proj_margin,
                    "raw_margin_rec": raw_pred_margin if is_rec_home else -raw_pred_margin,
                    "pred_total": pred_total, "ou_pick": ou_pick,
                    "confidence": conf, "ou_confidence": ou_conf,
                    "withhold_spread": withhold_spread,
                    "missing_spread": not spread_fields["has_spread_line"],
                    "rec_form": rec_form, "opp_form": opp_form,
                    "rec_profile": insight_writer.team_profile(team_logs, rec_nba, as_of_date=match_date),
                    "opp_profile": insight_writer.team_profile(team_logs, opp_nba, as_of_date=match_date),
                    "rec_rest": insight_writer.rest_days(rec_form, match_date),
                    "opp_rest": insight_writer.rest_days(opp_form, match_date),
                    "h2h": insight_writer.head_to_head(team_logs, rec_nba, opp_nba, before_date=match_date),
                })
            except Exception as e:
                print(f"⚠️ Insight writer failed for match {m['id']} ({e}); using legacy text.")
                analysis_text_en, analysis_text_zh = generate_insight_bilingual(
                    rec_code, opp_code, is_rec_home, raw_df,
                )
                analysis_facts = pipeline_rules.insight_failure_analysis_facts(total_is_default)

            injury_source, injury_feats, preserved_out_players = _preserve_saved_official_injury(
                conn, m, injury_source, injury_feats
            )
            if preserved_out_players is not None:
                _remember_batch_out_players(
                    batch_out_players,
                    m["home_team"]["code"],
                    m["away_team"]["code"],
                    m.get("start_time") or m.get("date"),
                    injury_source,
                    injury_feats,
                )

            analysis_facts = _attach_bplus_facts(analysis_facts, {
                "model_version": (artifact or {}).get("model_version") if artifact else None,
                "injury_source": injury_source,
                "spread_source": spread_source,
                "total_source": total_source,
                "out_players": (
                    preserved_out_players
                    if preserved_out_players is not None
                    else _current_out_players(
                        injury_feats, m["home_team"]["code"], m["away_team"]["code"]
                    )
                ),
            })

            if my_proj_margin > 0:
                logic_str_en = f"AI projects {rec_code} to win by {abs(my_proj_margin):.1f} pts"
                logic_str_zh = f"AI 預測 {rec_code} 贏 {abs(my_proj_margin):.1f} 分"
            else:
                logic_str_en = f"AI projects {rec_code} to lose by {abs(my_proj_margin):.1f} pts"
                logic_str_zh = f"AI 預測 {rec_code} 輸 {abs(my_proj_margin):.1f} 分"

            if not spread_fields["has_spread_line"]:
                line_info_val = ""
                spread_logic_out_en = spread_fields["spread_logic"]
                spread_logic_out_zh = spread_fields["spread_logic_zh"]
                confidence_out = spread_fields["confidence_score"]
                published_rec_id = None
                print(
                    f"   -> {m['away_team']['code']} @ {m['home_team']['code']}: "
                    f"缺讓分盤口，不發佈讓分"
                )
            elif withhold_spread:
                line_info_val = ""
                spread_logic_out_en = "Spread pick withheld (large underdog filter)."
                spread_logic_out_zh = "因大受讓政策，本場不發佈讓分建議。"
                confidence_out = ou_conf
                published_rec_id = spread_fields["recommended_team_id"]
                print(
                    f"   -> {m['away_team']['code']} @ {m['home_team']['code']}: "
                    f"政策B 不發佈讓分 [{rec_code}] |line|={abs(vs):.1f}，仍更新 O/U"
                )
            else:
                line_info_val = spread_fields["line_info"]
                spread_logic_out_en = logic_str_en
                spread_logic_out_zh = logic_str_zh
                confidence_out = conf
                published_rec_id = spread_fields["recommended_team_id"]

            picks.append({
                "match_id": m['id'],
                "recommended_team_id": published_rec_id,
                "confidence_score": confidence_out,
                "spread_logic": spread_logic_out_en,
                "spread_logic_zh": spread_logic_out_zh,
                "line_info": line_info_val,
                "ou_pick": ou_pick,
                "ou_line": total_fields["ou_line"],
                "ou_confidence": ou_conf,
                "analysis_content": analysis_text_en,
                "analysis_content_zh": analysis_text_zh,
                "analysis_facts": analysis_facts,
                # 供前端顯示：推薦隊視角淨勝分（正=預測贏幾分，負=預測輸幾分）；模型預測總分
                "predicted_margin": round(float(my_proj_margin), 2),
                "predicted_total": round(float(pred_total), 2),
                "created_at": datetime.utcnow().isoformat()
            })
            if spread_fields["has_spread_line"] and not withhold_spread:
                print(f"   -> {m['away_team']['code']} @ {m['home_team']['code']}: 預測更新 [{rec_code}]")

        except Exception as e:
            print(f"⚠️ Error {m['id']}: {e}")

    # 寫入
    if picks:
        try:
            written = 0
            for p in picks:
                latest = pipeline_rules.reload_match(conn, p["match_id"])
                if latest is None:
                    continue
                if latest.get("status") in (
                    "STATUS_FINAL", "STATUS_FINISHED", "Final", "STATUS_IN_PROGRESS"
                ) and not CHEAT_MODE:
                    continue
                write_now = datetime.now(timezone.utc)
                if not pipeline_rules.is_before_lock(latest, write_now, lock_mins):
                    continue
                sqlite_store.upsert_pick(conn, p)
                written += 1
            print(f"✅ 完成！已更新 {written} 筆未開賽預測。")
        except Exception as e:
            print(f"❌ 寫入失敗: {e}")
    else:
        print("✅ 無需更新 (沒有未開賽的比賽)。")

if __name__ == "__main__":
    run()