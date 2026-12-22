import sqlite_store
from pipeline_rules import (
    historical_default_total,
    historical_missing_spread,
    published_spread_for_grading,
    real_line,
)


def _float_line(value):
    return real_line(value)


def _spread_line_for_settle(row):
    saved = row["line_info"]
    saved_line = _float_line(saved)
    if saved_line is not None:
        return saved_line
    # Historical rows with no saved pick-time line may fall back to the match line.
    # Empty line_info means the spread was not published (missing line or policy B).
    if saved is None:
        return _float_line(row["vegas_spread"])
    return None


def total_is_default(row) -> bool:
    return historical_default_total(
        row["ou_line"],
        row["analysis_facts"] if "analysis_facts" in row.keys() else None,
    )


def _total_line_for_settle(row):
    if total_is_default(row):
        return None
    saved_line = _float_line(row["ou_line"])
    if saved_line is not None:
        return saved_line
    if row["ou_line"] is None:
        return _float_line(row["vegas_total"])
    return None


def settle(conn):
    rows = conn.execute(
        """
        SELECT p.id AS pick_id, p.line_info, p.recommended_team_id, p.ou_pick, p.ou_line,
               p.spread_outcome, p.total_outcome, p.analysis_facts,
               m.home_team_id, m.away_team_id, m.home_score, m.away_score, m.vegas_spread, m.vegas_total, m.status
        FROM aggregated_picks p
        JOIN matches m ON m.id = p.match_id
        WHERE m.status IN ('STATUS_FINAL', 'STATUS_FINISHED', 'Final')
        """
    ).fetchall()
    updated = 0
    for row in rows:
        if row["home_score"] is None or row["away_score"] is None:
            continue
        spread = total = None
        if published_spread_for_grading(row["recommended_team_id"], row["line_info"]) and not historical_missing_spread(
            row["line_info"], row["analysis_facts"] if "analysis_facts" in row.keys() else None
        ):
            spread_line = _spread_line_for_settle(row)
            if spread_line is not None:
                margin = row["home_score"] - row["away_score"]
                covered = margin + spread_line
                if row["recommended_team_id"] == row["home_team_id"]:
                    spread = "WIN" if covered > 0 else "LOSS" if covered < 0 else "PUSH"
                elif (
                    row["away_team_id"] is not None
                    and row["recommended_team_id"] == row["away_team_id"]
                ):
                    spread = "LOSS" if covered > 0 else "WIN" if covered < 0 else "PUSH"
        total_line = _total_line_for_settle(row)
        if row["ou_pick"] and total_line is not None:
            points = row["home_score"] + row["away_score"]
            line = total_line
            if points == line:
                total = "PUSH"
            elif row["ou_pick"] == "OVER":
                total = "WIN" if points > line else "LOSS"
            else:
                total = "WIN" if points < line else "LOSS"
        if spread == row["spread_outcome"] and total == row["total_outcome"]:
            continue
        sqlite_store.grade_pick(conn, row["pick_id"], spread, total)
        updated += 1
    return updated


def grade_picks():
    print("1. 正在進行賽果結算 (Grading)...")
    updates_count = settle(sqlite_store.connect())
    if updates_count == 0:
        print("✅ 無需結算的預測。")
    else:
        print(f"🎉 結算完成！共更新 {updates_count} 筆資料。")


if __name__ == "__main__":
    grade_picks()
