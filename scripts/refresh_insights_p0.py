#!/usr/bin/env python3
"""Rewrite analysis copy/facts for existing picks without changing published sides or grades.

`aggregated_picks.predicted_margin` is stored from the recommended team's perspective
(positive = that team is projected to win by N). That is the same convention as
`insight_writer.build_insight(..., pred_margin_rec=...)`.
"""
from __future__ import annotations

import argparse
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

import insight_writer
import pipeline_rules
import sqlite_store
from publish_guard import validate_snapshot_payload

FROZEN_FIELDS = (
    "recommended_team_id",
    "confidence_score",
    "line_info",
    "ou_pick",
    "ou_line",
    "ou_confidence",
    "predicted_margin",
    "predicted_total",
    "spread_outcome",
    "total_outcome",
)


def _facts_dict(raw):
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str) and raw.strip():
        try:
            parsed = json.loads(raw)
        except ValueError:
            return {}
        return parsed if isinstance(parsed, dict) else {}
    return {}


def _team(conn, team_id):
    if team_id is None:
        return None
    row = conn.execute(
        "SELECT id, code, name, full_name, nba_team_id FROM teams WHERE id=?",
        (team_id,),
    ).fetchone()
    return dict(row) if row else None


def _projection(facts):
    projection = facts.get("projection") if isinstance(facts.get("projection"), dict) else {}
    return projection


def _home_line_from_facts(facts, rec_is_home):
    market_line = _projection(facts).get("market_line")
    if market_line is None or market_line == "":
        return None
    try:
        rec_line = float(market_line)
    except (TypeError, ValueError):
        return None
    return rec_line if rec_is_home else -rec_line


def _home_line_from_market_margin(facts, rec_is_home):
    """Recover the recommended spread from same-convention market_margin: rec_line = -market_margin."""
    market_margin = _projection(facts).get("market_margin")
    if market_margin is None or market_margin == "":
        return None
    try:
        rec_margin = float(market_margin)
    except (TypeError, ValueError):
        return None
    if abs(rec_margin) <= 1e-9:
        return None
    rec_line = -rec_margin
    return rec_line if rec_is_home else -rec_line


def _copy_indicates_withhold(row):
    zh = row["analysis_content_zh"] or ""
    en = row["analysis_content"] or ""
    return "大受讓規則" in zh or "large-underdog rule" in en


def _refresh_spread_state(row, facts, rec_is_home):
    """Keep the originally published spread state; never rewrite it from a later vegas_spread."""
    original_rec = row["recommended_team_id"]
    line_info = row["line_info"]
    if original_rec is None or pipeline_rules.historical_missing_spread(line_info, facts):
        return None, True, False
    withheld = _copy_indicates_withhold(row) or not pipeline_rules.published_spread_for_grading(
        original_rec, line_info
    )
    if withheld:
        saved_line = pipeline_rules.real_line(line_info)
        if saved_line is not None:
            return saved_line, False, True
        facts_line = _home_line_from_facts(facts, rec_is_home)
        if facts_line is not None:
            return facts_line, False, True
        margin_line = _home_line_from_market_margin(facts, rec_is_home)
        if margin_line is not None:
            return margin_line, False, True
        return None, False, True
    saved_line = pipeline_rules.real_line(line_info)
    if saved_line is not None:
        return saved_line, False, False
    facts_line = _home_line_from_facts(facts, rec_is_home)
    if facts_line is not None:
        return facts_line, False, False
    return None, True, False


def _recover_rec_id(row, home, away):
    """Keep the original write-up side when the published recommendation is missing."""
    zh = row["analysis_content_zh"] or ""
    en = row["analysis_content"] or ""
    for team in (home, away):
        code = team["code"]
        if (
            f"市場開 {code} " in zh
            or f"模型預測 {code} " in zh
            or f"模型估 {code} " in zh
            or f"The market has {code} " in en
            or f"for {code} (" in en
        ):
            return team["id"]
    pred = row["predicted_margin"]
    spread = pipeline_rules.real_line(row["vegas_spread"])
    if pred is not None and spread is not None:
        cutoff = -float(spread)
        home_pick = float(pred) > cutoff
        away_home_margin = -float(pred)
        away_pick = away_home_margin <= cutoff
        if home_pick and not (away_home_margin > cutoff):
            return home["id"]
        if (not home_pick) and away_pick:
            return away["id"]
        return home["id"] if home_pick else away["id"]
    if pred is not None:
        return home["id"] if float(pred) >= 0 else away["id"]
    return home["id"]


def refresh(db_path: str) -> int:
    conn = sqlite_store.connect(db_path)
    try:
        team_logs = insight_writer.load_team_logs()
    except Exception:
        team_logs = None

    rows = conn.execute(
        """
        SELECT p.*, m.date AS match_date, m.home_team_id, m.away_team_id,
               m.vegas_spread, m.vegas_total
        FROM aggregated_picks p
        JOIN matches m ON m.id = p.match_id
        ORDER BY p.id
        """
    ).fetchall()

    frozen_before = {
        row["match_id"]: {field: row[field] for field in FROZEN_FIELDS}
        for row in rows
    }

    updated = 0
    for row in rows:
        match_date = str(row["match_date"])[:10]
        home = _team(conn, row["home_team_id"])
        away = _team(conn, row["away_team_id"])
        if not home or not away:
            raise RuntimeError(f"missing teams for match {row['match_id']}")
        facts = _facts_dict(row["analysis_facts"])
        rec_id = row["recommended_team_id"]
        if rec_id is None:
            rec_id = _recover_rec_id(row, home, away)
        rec_id = int(rec_id)
        rec_is_home = rec_id == int(row["home_team_id"])
        rec = home if rec_is_home else away
        opp = away if rec_is_home else home
        rec_nba = rec.get("nba_team_id")
        opp_nba = opp.get("nba_team_id")

        try:
            effects = (
                insight_writer.historical_effects(team_logs, before_date=match_date)
                if team_logs is not None
                else {}
            )
        except Exception:
            effects = {}

        spread_line, missing_spread, withhold = _refresh_spread_state(row, facts, rec_is_home)
        ou_line = pipeline_rules.real_line(row["ou_line"])
        total_is_default = ou_line is None
        insight_total = ou_line if ou_line is not None else pipeline_rules.real_line(row["vegas_total"])
        pred_margin_rec = float(row["predicted_margin"] or 0.0)
        projection = _projection(facts)
        raw_margin = projection.get("raw_margin")
        raw_margin_rec = float(raw_margin) if raw_margin is not None else pred_margin_rec
        pred_total = float(row["predicted_total"] or 0.0)

        rec_form = insight_writer.season_form(conn, rec["id"], match_date)
        opp_form = insight_writer.season_form(conn, opp["id"], match_date)
        record_src = insight_writer.model_record(conn, match_date)
        conf = row["confidence_score"] if row["confidence_score"] is not None else 50
        record = {
            "spread": record_src["spread"],
            "total": record_src["total"],
            "spread_at_conf": record_src["tally"](record_src["_spread"], conf),
        }
        league = {
            "profile": (
                insight_writer.league_context(team_logs, as_of_date=match_date)
                if team_logs is not None
                else {"teams": 0, "avg": {}, "rank": {}}
            ),
            "effects": effects,
            "season": insight_writer.season_ranks(conn, match_date),
            "sigmas": insight_writer.line_sigmas(conn, match_date),
            "record": record,
        }
        rec_profile = (
            insight_writer.team_profile(team_logs, int(rec_nba), as_of_date=match_date)
            if team_logs is not None and rec_nba is not None
            else None
        )
        opp_profile = (
            insight_writer.team_profile(team_logs, int(opp_nba), as_of_date=match_date)
            if team_logs is not None and opp_nba is not None
            else None
        )
        h2h = (
            insight_writer.head_to_head(team_logs, int(rec_nba), int(opp_nba), before_date=match_date)
            if team_logs is not None and rec_nba is not None and opp_nba is not None
            else []
        )
        en, zh, new_facts = insight_writer.build_insight({
            "match_id": row["match_id"],
            "date": match_date,
            "rec_code": rec["code"],
            "opp_code": opp["code"],
            "rec_nba": rec_nba,
            "opp_nba": opp_nba,
            "rec_db_id": rec["id"],
            "opp_db_id": opp["id"],
            "league": league,
            "rec_is_home": rec_is_home,
            "home_code": home["code"],
            "vegas_spread": spread_line,
            "vegas_total": insight_total,
            "total_is_default": total_is_default,
            "pred_margin_rec": pred_margin_rec,
            "raw_margin_rec": raw_margin_rec,
            "pred_total": pred_total,
            "ou_pick": row["ou_pick"],
            "confidence": float(conf),
            "ou_confidence": row["ou_confidence"],
            "withhold_spread": withhold,
            "missing_spread": missing_spread,
            "rec_form": rec_form,
            "opp_form": opp_form,
            "rec_profile": rec_profile,
            "opp_profile": opp_profile,
            "rec_rest": insight_writer.rest_days(rec_form, match_date),
            "opp_rest": insight_writer.rest_days(opp_form, match_date),
            "h2h": h2h,
        })
        if isinstance(facts.get("bplus"), dict):
            new_facts = dict(new_facts)
            new_facts["bplus"] = facts["bplus"]
        conn.execute(
            """
            UPDATE aggregated_picks
            SET analysis_content=?, analysis_content_zh=?, analysis_facts=?
            WHERE match_id=?
            """,
            (en, zh, json.dumps(new_facts, ensure_ascii=False, default=str), row["match_id"]),
        )
        updated += 1

    payload = sqlite_store.export_snapshot(conn)
    errors = validate_snapshot_payload(payload)
    if errors:
        conn.rollback()
        preview = "\n".join(errors[:20])
        raise SystemExit(f"publish gate failed after refresh ({len(errors)} errors):\n{preview}")

    for row in conn.execute(
        """
        SELECT match_id, recommended_team_id, confidence_score, line_info, ou_pick, ou_line,
               ou_confidence, predicted_margin, predicted_total, spread_outcome, total_outcome
        FROM aggregated_picks
        """
    ):
        before = frozen_before[row["match_id"]]
        after = {field: row[field] for field in FROZEN_FIELDS}
        if after != before:
            conn.rollback()
            raise SystemExit(f"refresh mutated frozen pick fields for match {row['match_id']}")

    conn.commit()
    print(f"refreshed analysis for {updated} picks; publish gate clean")
    return updated


def main():
    parser = argparse.ArgumentParser(description="Refresh P0 analysis text without changing picks or grades")
    parser.add_argument("--db", default=os.environ.get("NBA_SQLITE_PATH", sqlite_store.DEFAULT_PATH))
    args = parser.parse_args()
    refresh(args.db)


if __name__ == "__main__":
    main()
