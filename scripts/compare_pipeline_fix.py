"""Read-only before/after grading comparison for the pipeline fix.

This script does not rerun the live picker. The "after" numbers are an estimate
reconstructed from historically saved pick fields in public-snapshot.json.
The proxy estimate uses post-game matches.vegas_spread / vegas_total as a stand-in
for lines that may have appeared before tip; historical snapshots have no line
time series, so that estimate cannot prove a line existed 15 minutes before tip.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from pipeline_rules import (
    historical_default_total,
    historical_missing_spread,
    spread_pick_fields,
    total_pick_fields,
)

SNAPSHOT = ROOT / "web-app" / "data" / "public-snapshot.json"
DATE_START = "2026-10-20"
DATE_END = "2026-12-20"
DEFAULT_JSON = Path("/tmp/compare_pipeline_fix.json")


def _float_line(value):
    if value is None:
        return None
    if isinstance(value, str) and value.strip() == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _in_window(match_date: str) -> bool:
    day = (match_date or "")[:10]
    return DATE_START <= day <= DATE_END


def load_graded_games(snapshot_path: Path) -> list[dict]:
    data = json.loads(snapshot_path.read_text(encoding="utf-8"))
    games = []
    for pick in data.get("picks", []):
        match = pick.get("matches") or {}
        if not _in_window(match.get("date") or ""):
            continue
        if pick.get("spread_outcome") in (None, "") and pick.get("total_outcome") in (None, ""):
            continue
        games.append(pick)
    return games


def grade_spread(home_score, away_score, spread_line, recommended_team_id, home_team_id):
    if spread_line is None or recommended_team_id is None:
        return None
    covered = (home_score - away_score) + spread_line
    if recommended_team_id == home_team_id:
        return "WIN" if covered > 0 else "LOSS" if covered < 0 else "PUSH"
    return "LOSS" if covered > 0 else "WIN" if covered < 0 else "PUSH"


def grade_total(home_score, away_score, total_line, ou_pick):
    if not ou_pick or total_line is None:
        return None
    points = home_score + away_score
    if points == total_line:
        return "PUSH"
    if ou_pick == "OVER":
        return "WIN" if points > total_line else "LOSS"
    return "WIN" if points < total_line else "LOSS"


def before_outcomes(pick: dict) -> tuple[str | None, str | None]:
    """Reproduce the pre-fix grader: prefer matches lines, then saved pick lines."""
    match = pick.get("matches") or {}
    home_score, away_score = match.get("home_score"), match.get("away_score")
    if home_score is None or away_score is None:
        return None, None
    spread_line = _float_line(match.get("vegas_spread"))
    if spread_line is None:
        spread_line = _float_line(pick.get("line_info"))
    spread = None
    if pick.get("recommended_team_id") is not None:
        spread = grade_spread(
            home_score, away_score, spread_line, pick.get("recommended_team_id"), match.get("home_team_id")
        )
    total_line = _float_line(match.get("vegas_total"))
    if total_line is None:
        total_line = _float_line(pick.get("ou_line"))
    total = grade_total(home_score, away_score, total_line, pick.get("ou_pick"))
    return spread, total


def historical_spread_missing(pick: dict) -> bool:
    """Old picker stored line_info '0.0' when no spread was posted.

    Use the pick-time saved analysis_facts.probability.win_market: null plus
    line_info 0.0 means the placeholder, not a real pick'em. Rows without
    analysis_facts are not treated as missing. Limitation: there is no line
    time series, so this cannot prove whether a later posted line existed
    15 minutes before tip.
    """
    return historical_missing_spread(pick.get("line_info"), pick.get("analysis_facts"))


def _historical_default_total(pick: dict) -> bool:
    """Identify the old 225.0 placeholder from saved facts, then ou_line."""
    return historical_default_total(pick.get("ou_line"), pick.get("analysis_facts"))


def _blank_line_info(pick: dict) -> bool:
    line_info = pick.get("line_info")
    return line_info in (None, "") or (isinstance(line_info, str) and line_info.strip() == "")


def after_outcomes(pick: dict) -> tuple[str | None, str | None, dict]:
    match = pick.get("matches") or {}
    home_score, away_score = match.get("home_score"), match.get("away_score")
    flags = {
        "spread_no_line": False,
        "spread_policy_b": False,
        "total_no_line": False,
    }
    if home_score is None or away_score is None:
        return None, None, flags

    spread = None
    if _blank_line_info(pick):
        flags["spread_policy_b"] = True
    elif historical_spread_missing(pick):
        flags["spread_no_line"] = True
    else:
        spread = grade_spread(
            home_score,
            away_score,
            _float_line(pick.get("line_info")),
            pick.get("recommended_team_id"),
            match.get("home_team_id"),
        )

    total = None
    if pick.get("ou_pick") in (None, "") or _historical_default_total(pick):
        flags["total_no_line"] = True
    else:
        total = grade_total(home_score, away_score, _float_line(pick.get("ou_line")), pick.get("ou_pick"))
    return spread, total, flags


def home_predicted_margin(pick: dict) -> float | None:
    """Saved predicted_margin is recommended-team perspective; convert to home."""
    margin = _float_line(pick.get("predicted_margin"))
    rec_id = pick.get("recommended_team_id")
    home_id = (pick.get("matches") or {}).get("home_team_id")
    if margin is None or rec_id is None or home_id is None:
        return None
    return margin if rec_id == home_id else -margin


def proxy_outcomes(pick: dict) -> tuple[str | None, str | None, dict]:
    """Re-pick missing-line games against post-game saved market lines."""
    match = pick.get("matches") or {}
    home_score, away_score = match.get("home_score"), match.get("away_score")
    flags = {
        "spread_no_line": False,
        "spread_policy_b": False,
        "total_no_line": False,
        "spread_proxy": False,
        "total_proxy": False,
    }
    if home_score is None or away_score is None:
        return None, None, flags

    spread = None
    if _blank_line_info(pick):
        flags["spread_policy_b"] = True
    elif historical_spread_missing(pick):
        proxy_spread = _float_line(match.get("vegas_spread"))
        home_margin = home_predicted_margin(pick)
        if proxy_spread is None or home_margin is None:
            flags["spread_no_line"] = True
        else:
            fields = spread_pick_fields(
                raw_spread=proxy_spread,
                pred_margin=home_margin,
                home_team_id=match.get("home_team_id"),
                away_team_id=match.get("away_team_id"),
                spread_confidence=pick.get("confidence_score"),
                ou_confidence=pick.get("ou_confidence"),
            )
            if fields["withhold_spread"] or fields["recommended_team_id"] is None:
                flags["spread_policy_b"] = bool(fields["withhold_spread"])
                flags["spread_no_line"] = not fields["withhold_spread"]
            else:
                flags["spread_proxy"] = True
                spread = grade_spread(
                    home_score,
                    away_score,
                    proxy_spread,
                    fields["recommended_team_id"],
                    match.get("home_team_id"),
                )
    else:
        spread = grade_spread(
            home_score,
            away_score,
            _float_line(pick.get("line_info")),
            pick.get("recommended_team_id"),
            match.get("home_team_id"),
        )

    total = None
    if _historical_default_total(pick) or pick.get("ou_pick") in (None, ""):
        proxy_total = _float_line(match.get("vegas_total"))
        pred_total = _float_line(pick.get("predicted_total"))
        if proxy_total is None or pred_total is None:
            flags["total_no_line"] = True
        else:
            fields = total_pick_fields(proxy_total, pred_total)
            flags["total_proxy"] = True
            total = grade_total(home_score, away_score, fields["ou_line"], fields["ou_pick"])
    else:
        total = grade_total(home_score, away_score, _float_line(pick.get("ou_line")), pick.get("ou_pick"))
    return spread, total, flags


def tally(outcomes: list[str | None]) -> dict:
    wins = sum(1 for item in outcomes if item == "WIN")
    losses = sum(1 for item in outcomes if item == "LOSS")
    pushes = sum(1 for item in outcomes if item == "PUSH")
    decided = wins + losses
    graded = wins + losses + pushes
    skipped = len(outcomes) - graded
    return {
        "win": wins,
        "loss": losses,
        "push": pushes,
        "graded": graded,
        "skipped": skipped,
        "win_rate_decided": (wins / decided) if decided else None,
        "win_rate_all_games": (wins / len(outcomes)) if outcomes else None,
    }


def pct(value: float | None) -> str:
    if value is None:
        return "n/a"
    return f"{value * 100:.1f}%"


def format_market(label: str, stats: dict) -> str:
    return (
        f"{label}: {stats['win']} 勝 / {stats['loss']} 負 / {stats['push']} 走盤"
        f"  勝率 {stats['win']}/{stats['win'] + stats['loss']} = {pct(stats['win_rate_decided'])}"
        f"  （計入 {stats['graded']} 場，不選邊 {stats['skipped']} 場）"
    )


def compare(snapshot_path: Path) -> dict:
    games = load_graded_games(snapshot_path)
    before_spread, before_total = [], []
    after_spread, after_total = [], []
    proxy_spread, proxy_total = [], []
    spread_changed = 0
    total_changed = 0
    missing_spread = 0
    policy_b = 0
    missing_total = 0
    proxy_spread_skipped = 0
    proxy_total_skipped = 0
    proxy_policy_b = 0
    proxy_repick_policy_b = 0

    for pick in games:
        b_spread, b_total = before_outcomes(pick)
        a_spread, a_total, flags = after_outcomes(pick)
        p_spread, p_total, p_flags = proxy_outcomes(pick)
        before_spread.append(b_spread)
        before_total.append(b_total)
        after_spread.append(a_spread)
        after_total.append(a_total)
        proxy_spread.append(p_spread)
        proxy_total.append(p_total)
        if a_spread != b_spread:
            spread_changed += 1
        if a_total != b_total:
            total_changed += 1
        if flags["spread_no_line"]:
            missing_spread += 1
        if flags["spread_policy_b"]:
            policy_b += 1
        if flags["total_no_line"]:
            missing_total += 1
        if p_spread is None:
            proxy_spread_skipped += 1
        if p_total is None:
            proxy_total_skipped += 1
        if p_flags["spread_policy_b"]:
            proxy_policy_b += 1
            if historical_spread_missing(pick):
                proxy_repick_policy_b += 1

    return {
        "note": "依歷史保存欄位回推的估計，不是重跑線上管線。",
        "snapshot": str(snapshot_path),
        "games": len(games),
        "date_start": DATE_START,
        "date_end": DATE_END,
        "before": {
            "spread": tally(before_spread),
            "total": tally(before_total),
            "rule": "讓分優先 matches.vegas_spread，大小分優先 matches.vegas_total",
        },
        "after": {
            "spread": tally(after_spread),
            "total": tally(after_total),
            "rule": "凍結時點口徑：用選邊當下保存的 line_info / ou_line 重結；歷史缺盤口與政策 B 不計入",
            "spread_excluded_missing_line": missing_spread,
            "spread_excluded_policy_b": policy_b,
            "total_excluded_missing_line": missing_total,
            "identification": {
                "spread_missing": (
                    "歷史 line_info 為 0.0 且選邊當下保存的 analysis_facts.probability.win_market 為 null，"
                    "視為當時沒有讓分盤口而寫入虛擬 0.0。真實平盤的 win_market 不為 null，即使後來盤口變動也不算缺盤。"
                    "沒有 analysis_facts 的舊資料不依此規則判定。"
                    "限制是沒有盤口時間序列，無法分辨後來才出現的盤口是否在開賽前 15 分鐘已存在。"
                ),
                "policy_b": "line_info 為空字串，代表政策 B 不發佈讓分",
                "total_missing": "優先看 analysis_facts.projection.total_is_default；若無 facts 且 ou_line 為 225.0 則視為當時預設大小分",
            },
        },
        "proxy": {
            "spread": tally(proxy_spread),
            "total": tally(proxy_total),
            "rule": (
                "替代估計／回推估計：選邊當下缺盤口的場次，用賽後保存的 matches.vegas_spread / "
                "vegas_total 當作開賽前可得盤口的代理，並用保存的模型預測重新選邊後結算。"
                "代理盤口不存在則不選邊；政策 B 不發佈的仍不計入。"
            ),
            "spread_skipped": proxy_spread_skipped,
            "total_skipped": proxy_total_skipped,
            "spread_policy_b": proxy_policy_b,
            "spread_repick_policy_b": proxy_repick_policy_b,
            "limitation": (
                "歷史資料沒有盤口時間序列，無法知道鎖盤修正後、開賽前 15 分鐘時盤口是否已出現。"
                "此組數字是回推估計，不是當時實際可鎖到的盤口。"
            ),
        },
        "changed_games": {
            "spread": spread_changed,
            "total": total_changed,
        },
    }


def print_report(report: dict) -> None:
    print("=== 管線修正回測比較 ===")
    print(report["note"])
    print(f"樣本: {report['games']} 場，match.date {report['date_start']} 至 {report['date_end']}")
    print()
    print("【修正前】重現舊 grade_picks：讓分優先 matches.vegas_spread，大小分優先 matches.vegas_total")
    print(" ", format_market("讓分", report["before"]["spread"]))
    print(" ", format_market("大小分", report["before"]["total"]))
    print()
    print("【修正後】凍結時點口徑：缺盤口不選邊。依歷史保存欄位回推的估計，不是重跑線上管線")
    print(" ", format_market("讓分", report["after"]["spread"]))
    print(" ", format_market("大小分", report["after"]["total"]))
    print(f"  修正後不選邊（缺讓分盤口）: {report['after']['spread_excluded_missing_line']} 場")
    print(f"  政策 B 不計入: {report['after']['spread_excluded_policy_b']} 場")
    print(f"  修正後不選邊（缺大小分盤口）: {report['after']['total_excluded_missing_line']} 場")
    print(f"  前後結果不同: 讓分 {report['changed_games']['spread']} 場，大小分 {report['changed_games']['total']} 場")
    ident = report["after"]["identification"]
    print()
    print("辨識方式:")
    print(f"  - 缺讓分: {ident['spread_missing']}")
    print(f"  - 政策 B: {ident['policy_b']}")
    print(f"  - 缺大小分: {ident['total_missing']}")
    print()
    print("【替代估計】代理盤口口徑（回推估計，不是當時實際鎖盤結果）")
    print(f"  {report['proxy']['limitation']}")
    print(" ", format_market("讓分", report["proxy"]["spread"]))
    print(" ", format_market("大小分", report["proxy"]["total"]))
    print(f"  替代估計不選邊（讓分）: {report['proxy']['spread_skipped']} 場")
    print(f"  替代估計不選邊（大小分）: {report['proxy']['total_skipped']} 場")
    print(f"  替代估計政策 B 不計入: {report['proxy']['spread_policy_b']} 場"
          f"（含原本不發佈 {report['after']['spread_excluded_policy_b']} 場，"
          f"以及缺盤口場次用代理盤口重選後新觸發 {report['proxy']['spread_repick_policy_b']} 場）")
    print(f"  規則: {report['proxy']['rule']}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Compare grading before/after the pipeline fix")
    parser.add_argument("--snapshot", type=Path, default=SNAPSHOT)
    parser.add_argument("--json-out", type=Path, default=DEFAULT_JSON)
    args = parser.parse_args()
    snapshot_path = args.snapshot
    report = compare(snapshot_path)
    print_report(report)
    out = args.json_out
    if out.resolve() == snapshot_path.resolve():
        print("拒絕覆寫快照檔。", file=sys.stderr)
        return 1
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"JSON: {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
