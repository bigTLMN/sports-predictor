import os
import tempfile
import unittest

os.environ["NBA_SQLITE_PATH"] = os.path.join(tempfile.mkdtemp(), "nba.sqlite")

import grade_picks
import sqlite_store


class GradeTests(unittest.TestCase):
    def test_home_cover_and_under_total(self):
        conn = sqlite_store.connect(os.environ["NBA_SQLITE_PATH"])
        home = sqlite_store.upsert_team(conn, "LAL", "Lakers", "Los Angeles Lakers", None, 1)
        away = sqlite_store.upsert_team(conn, "BOS", "Celtics", "Boston Celtics", None, 2)
        match_id = sqlite_store.upsert_match(conn, {
            "date": "2026-10-18", "start_time": "2026-10-18T23:00:00Z",
            "home_team_id": home, "away_team_id": away, "status": "STATUS_FINISHED",
            "home_score": 110, "away_score": 100, "period_scores": None,
            "vegas_spread": -3.5, "vegas_total": 220.5,
        })
        sqlite_store.upsert_pick(conn, {
            "match_id": match_id, "recommended_team_id": home, "confidence_score": 60,
            "spread_logic": "en", "spread_logic_zh": "zh", "line_info": "-3.5",
            "ou_pick": "OVER", "ou_line": 220.5, "ou_confidence": 55,
            "analysis_content": "a", "analysis_content_zh": "甲",
            "predicted_margin": 4.0, "predicted_total": 230.0, "created_at": "2026-10-17T00:00:00",
        })
        updated = grade_picks.settle(conn)
        row = conn.execute(
            "SELECT spread_outcome, total_outcome FROM aggregated_picks WHERE match_id=?",
            (match_id,),
        ).fetchone()
        self.assertEqual(updated, 1)
        self.assertEqual(row["spread_outcome"], "WIN")
        self.assertEqual(row["total_outcome"], "LOSS")

    def test_spread_uses_saved_pick_line_when_match_line_later_changes(self):
        conn = sqlite_store.connect(os.environ["NBA_SQLITE_PATH"])
        home = sqlite_store.upsert_team(conn, "SAC", "Kings", "Sacramento Kings", None, 10)
        away = sqlite_store.upsert_team(conn, "POR", "Blazers", "Portland Trail Blazers", None, 11)
        match_id = sqlite_store.upsert_match(conn, {
            "date": "2026-10-23", "start_time": "2026-10-23T02:00:00Z",
            "home_team_id": home, "away_team_id": away, "status": "STATUS_FINISHED",
            "home_score": 120, "away_score": 128, "period_scores": None,
            "vegas_spread": 9.5, "vegas_total": 230.0,
        })
        sqlite_store.upsert_pick(conn, {
            "match_id": match_id, "recommended_team_id": home, "confidence_score": 60,
            "spread_logic": "en", "spread_logic_zh": "zh", "line_info": "7.5",
            "ou_pick": "OVER", "ou_line": 230.0, "ou_confidence": 55,
            "analysis_content": "a", "analysis_content_zh": "甲",
            "predicted_margin": -4.8, "predicted_total": 235.0, "created_at": "2026-10-22T00:00:00",
            "spread_outcome": "LOSS",
        })
        grade_picks.settle(conn)
        row = conn.execute(
            "SELECT spread_outcome FROM aggregated_picks WHERE match_id=?",
            (match_id,),
        ).fetchone()
        # Home margin -8 vs saved +7.5 is a loss; closing +9.5 would have been a win.
        self.assertEqual(row["spread_outcome"], "LOSS")

    def test_total_uses_saved_line_after_market_total_is_cleared(self):
        conn = sqlite_store.connect(os.environ["NBA_SQLITE_PATH"])
        home = sqlite_store.upsert_team(conn, "DET", "Pistons", "Detroit Pistons", None, 3)
        away = sqlite_store.upsert_team(conn, "BOS", "Celtics", "Boston Celtics", None, 2)
        match_id = sqlite_store.upsert_match(conn, {
            "date": "2026-10-20", "start_time": "2026-10-20T23:00:00Z",
            "home_team_id": home, "away_team_id": away, "status": "STATUS_FINISHED",
            "home_score": 121, "away_score": 113, "period_scores": None,
            "vegas_spread": 1.5, "vegas_total": None,
        })
        sqlite_store.upsert_pick(conn, {
            "match_id": match_id, "recommended_team_id": home, "confidence_score": 60,
            "spread_logic": "en", "spread_logic_zh": "zh", "line_info": "1.5",
            "ou_pick": "UNDER", "ou_line": 222.5, "ou_confidence": 55,
            "analysis_content": "a", "analysis_content_zh": "甲",
            "predicted_margin": 4.0, "predicted_total": 210.0, "created_at": "2026-10-20T00:00:00",
        })
        grade_picks.settle(conn)
        row = conn.execute(
            "SELECT total_outcome FROM aggregated_picks WHERE match_id=?",
            (match_id,),
        ).fetchone()
        self.assertEqual(row["total_outcome"], "LOSS")

    def test_total_uses_saved_ou_line_when_match_total_later_changes(self):
        conn = sqlite_store.connect(os.environ["NBA_SQLITE_PATH"])
        home = sqlite_store.upsert_team(conn, "MIA", "Heat", "Miami Heat", None, 20)
        away = sqlite_store.upsert_team(conn, "CHA", "Hornets", "Charlotte Hornets", None, 21)
        match_id = sqlite_store.upsert_match(conn, {
            "date": "2026-10-24", "start_time": "2026-10-24T23:00:00Z",
            "home_team_id": home, "away_team_id": away, "status": "STATUS_FINISHED",
            "home_score": 110, "away_score": 120, "period_scores": None,
            "vegas_spread": 3.5, "vegas_total": 230.5,
        })
        sqlite_store.upsert_pick(conn, {
            "match_id": match_id, "recommended_team_id": home, "confidence_score": 60,
            "spread_logic": "en", "spread_logic_zh": "zh", "line_info": "3.5",
            "ou_pick": "OVER", "ou_line": 226.5, "ou_confidence": 55,
            "analysis_content": "a", "analysis_content_zh": "甲",
            "predicted_margin": 2.0, "predicted_total": 232.0, "created_at": "2026-10-23T00:00:00",
        })
        grade_picks.settle(conn)
        row = conn.execute(
            "SELECT total_outcome FROM aggregated_picks WHERE match_id=?",
            (match_id,),
        ).fetchone()
        # 230 points vs saved 226.5 is OVER win; closing 230.5 would have been a loss.
        self.assertEqual(row["total_outcome"], "WIN")

    def test_regrades_spread_even_when_outcome_already_set(self):
        conn = sqlite_store.connect(os.environ["NBA_SQLITE_PATH"])
        home = sqlite_store.upsert_team(conn, "SAC", "Kings", "Sacramento Kings", None, 10)
        away = sqlite_store.upsert_team(conn, "POR", "Blazers", "Portland Trail Blazers", None, 11)
        match_id = sqlite_store.upsert_match(conn, {
            "date": "2026-10-23", "start_time": "2026-10-23T02:00:00Z",
            "home_team_id": home, "away_team_id": away, "status": "STATUS_FINISHED",
            "home_score": 120, "away_score": 128, "period_scores": None,
            "vegas_spread": 9.5, "vegas_total": 230.0,
        })
        sqlite_store.upsert_pick(conn, {
            "match_id": match_id, "recommended_team_id": home, "confidence_score": 60,
            "spread_logic": "en", "spread_logic_zh": "zh", "line_info": "7.5",
            "ou_pick": "UNDER", "ou_line": 232.5, "ou_confidence": 55,
            "analysis_content": "a", "analysis_content_zh": "甲",
            "predicted_margin": -4.8, "predicted_total": 229.0, "created_at": "2026-10-22T00:00:00",
            "spread_outcome": "LOSS",
        })
        grade_picks.settle(conn)
        row = conn.execute(
            "SELECT spread_outcome FROM aggregated_picks WHERE match_id=?",
            (match_id,),
        ).fetchone()
        self.assertEqual(row["spread_outcome"], "LOSS")

    def test_real_zero_saved_spread_does_not_fall_back_to_match_line(self):
        conn = sqlite_store.connect(os.path.join(tempfile.mkdtemp(), "nba.sqlite"))
        home = sqlite_store.upsert_team(conn, "NYK", "Knicks", "New York Knicks", None, 30)
        away = sqlite_store.upsert_team(conn, "BKN", "Nets", "Brooklyn Nets", None, 31)
        match_id = sqlite_store.upsert_match(conn, {
            "date": "2026-10-25", "start_time": "2026-10-25T23:00:00Z",
            "home_team_id": home, "away_team_id": away, "status": "STATUS_FINISHED",
            "home_score": 101, "away_score": 100, "period_scores": None,
            "vegas_spread": -5.5, "vegas_total": 220.5,
        })
        sqlite_store.upsert_pick(conn, {
            "match_id": match_id, "recommended_team_id": home, "confidence_score": 60,
            "spread_logic": "en", "spread_logic_zh": "zh", "line_info": "0.0",
            "ou_pick": "UNDER", "ou_line": 220.5, "ou_confidence": 55,
            "analysis_content": "a", "analysis_content_zh": "甲",
            "predicted_margin": 1.0, "predicted_total": 210.0, "created_at": "2026-10-24T00:00:00",
        })
        grade_picks.settle(conn)
        row = conn.execute(
            "SELECT spread_outcome FROM aggregated_picks WHERE match_id=?",
            (match_id,),
        ).fetchone()
        # PK: home won by 1 covers 0.0; falling back to -5.5 would be a loss.
        self.assertEqual(row["spread_outcome"], "WIN")

    def test_markets_without_recommendation_are_not_graded(self):
        conn = sqlite_store.connect(os.path.join(tempfile.mkdtemp(), "nba.sqlite"))
        home = sqlite_store.upsert_team(conn, "PHX", "Suns", "Phoenix Suns", None, 40)
        away = sqlite_store.upsert_team(conn, "DAL", "Mavericks", "Dallas Mavericks", None, 41)
        match_id = sqlite_store.upsert_match(conn, {
            "date": "2026-10-26", "start_time": "2026-10-26T23:00:00Z",
            "home_team_id": home, "away_team_id": away, "status": "STATUS_FINISHED",
            "home_score": 118, "away_score": 110, "period_scores": None,
            "vegas_spread": -6.5, "vegas_total": 228.5,
        })
        sqlite_store.upsert_pick(conn, {
            "match_id": match_id, "recommended_team_id": None, "confidence_score": None,
            "spread_logic": "", "spread_logic_zh": "", "line_info": "",
            "ou_pick": None, "ou_line": None, "ou_confidence": None,
            "analysis_content": "a", "analysis_content_zh": "甲",
            "predicted_margin": 4.0, "predicted_total": 230.0, "created_at": "2026-10-25T00:00:00",
        })
        updated = grade_picks.settle(conn)
        row = conn.execute(
            "SELECT spread_outcome, total_outcome FROM aggregated_picks WHERE match_id=?",
            (match_id,),
        ).fetchone()
        self.assertEqual(updated, 0)
        self.assertIsNone(row["spread_outcome"])
        self.assertIsNone(row["total_outcome"])

    def test_policy_b_unpublished_spread_is_not_graded(self):
        conn = sqlite_store.connect(os.path.join(tempfile.mkdtemp(), "nba.sqlite"))
        home = sqlite_store.upsert_team(conn, "OKC", "Thunder", "Oklahoma City Thunder", None, 50)
        away = sqlite_store.upsert_team(conn, "UTA", "Jazz", "Utah Jazz", None, 51)
        match_id = sqlite_store.upsert_match(conn, {
            "date": "2026-10-27", "start_time": "2026-10-27T23:00:00Z",
            "home_team_id": home, "away_team_id": away, "status": "STATUS_FINISHED",
            "home_score": 130, "away_score": 110, "period_scores": None,
            "vegas_spread": -14.5, "vegas_total": 230.5,
        })
        sqlite_store.upsert_pick(conn, {
            "match_id": match_id, "recommended_team_id": away, "confidence_score": 55,
            "spread_logic": "Spread pick withheld (large underdog filter).",
            "spread_logic_zh": "因大受讓政策，本場不發佈讓分建議。",
            "line_info": "",
            "ou_pick": "OVER", "ou_line": 230.5, "ou_confidence": 55,
            "analysis_content": "a", "analysis_content_zh": "甲",
            "predicted_margin": -2.0, "predicted_total": 236.0, "created_at": "2026-10-26T00:00:00",
        })
        grade_picks.settle(conn)
        row = conn.execute(
            "SELECT spread_outcome, total_outcome FROM aggregated_picks WHERE match_id=?",
            (match_id,),
        ).fetchone()
        self.assertIsNone(row["spread_outcome"])
        self.assertEqual(row["total_outcome"], "WIN")

    def test_legacy_pick_without_saved_line_falls_back_to_match_line(self):
        conn = sqlite_store.connect(os.path.join(tempfile.mkdtemp(), "nba.sqlite"))
        home = sqlite_store.upsert_team(conn, "CHI", "Bulls", "Chicago Bulls", None, 60)
        away = sqlite_store.upsert_team(conn, "CLE", "Cavaliers", "Cleveland Cavaliers", None, 61)
        match_id = sqlite_store.upsert_match(conn, {
            "date": "2026-10-28", "start_time": "2026-10-28T23:00:00Z",
            "home_team_id": home, "away_team_id": away, "status": "STATUS_FINISHED",
            "home_score": 112, "away_score": 108, "period_scores": None,
            "vegas_spread": -3.5, "vegas_total": None,
        })
        sqlite_store.upsert_pick(conn, {
            "match_id": match_id, "recommended_team_id": home, "confidence_score": 60,
            "spread_logic": "en", "spread_logic_zh": "zh", "line_info": None,
            "ou_pick": "UNDER", "ou_line": None, "ou_confidence": 55,
            "analysis_content": "a", "analysis_content_zh": "甲",
            "predicted_margin": 5.0, "predicted_total": 210.0, "created_at": "2026-10-27T00:00:00",
        })
        grade_picks.settle(conn)
        row = conn.execute(
            "SELECT spread_outcome, total_outcome FROM aggregated_picks WHERE match_id=?",
            (match_id,),
        ).fetchone()
        self.assertEqual(row["spread_outcome"], "WIN")
        self.assertIsNone(row["total_outcome"])

    def test_regrade_clears_spread_when_market_should_not_settle(self):
        conn = sqlite_store.connect(os.path.join(tempfile.mkdtemp(), "nba.sqlite"))
        home = sqlite_store.upsert_team(conn, "OKC", "Thunder", "Oklahoma City Thunder", None, 50)
        away = sqlite_store.upsert_team(conn, "UTA", "Jazz", "Utah Jazz", None, 51)
        match_id = sqlite_store.upsert_match(conn, {
            "date": "2026-10-27", "start_time": "2026-10-27T23:00:00Z",
            "home_team_id": home, "away_team_id": away, "status": "STATUS_FINISHED",
            "home_score": 130, "away_score": 110, "period_scores": None,
            "vegas_spread": -14.5, "vegas_total": 230.5,
        })
        pick_id = sqlite_store.upsert_pick(conn, {
            "match_id": match_id, "recommended_team_id": away, "confidence_score": 55,
            "spread_logic": "Spread pick withheld (large underdog filter).",
            "spread_logic_zh": "因大受讓政策，本場不發佈讓分建議。",
            "line_info": "",
            "ou_pick": "OVER", "ou_line": 230.5, "ou_confidence": 55,
            "analysis_content": "a", "analysis_content_zh": "甲",
            "predicted_margin": -2.0, "predicted_total": 236.0, "created_at": "2026-10-26T00:00:00",
        })
        sqlite_store.grade_pick(conn, pick_id, "WIN", "WIN")
        grade_picks.settle(conn)
        row = conn.execute(
            "SELECT spread_outcome, total_outcome FROM aggregated_picks WHERE match_id=?",
            (match_id,),
        ).fetchone()
        self.assertIsNone(row["spread_outcome"])
        self.assertEqual(row["total_outcome"], "WIN")

    def test_regrade_clears_total_when_ou_pick_missing(self):
        conn = sqlite_store.connect(os.path.join(tempfile.mkdtemp(), "nba.sqlite"))
        home = sqlite_store.upsert_team(conn, "PHX", "Suns", "Phoenix Suns", None, 40)
        away = sqlite_store.upsert_team(conn, "DAL", "Mavericks", "Dallas Mavericks", None, 41)
        match_id = sqlite_store.upsert_match(conn, {
            "date": "2026-10-26", "start_time": "2026-10-26T23:00:00Z",
            "home_team_id": home, "away_team_id": away, "status": "STATUS_FINISHED",
            "home_score": 118, "away_score": 110, "period_scores": None,
            "vegas_spread": -6.5, "vegas_total": 228.5,
        })
        pick_id = sqlite_store.upsert_pick(conn, {
            "match_id": match_id, "recommended_team_id": home, "confidence_score": 60,
            "spread_logic": "en", "spread_logic_zh": "zh", "line_info": "-6.5",
            "ou_pick": None, "ou_line": None, "ou_confidence": None,
            "analysis_content": "a", "analysis_content_zh": "甲",
            "predicted_margin": 4.0, "predicted_total": 230.0, "created_at": "2026-10-25T00:00:00",
        })
        sqlite_store.grade_pick(conn, pick_id, "WIN", "LOSS")
        grade_picks.settle(conn)
        row = conn.execute(
            "SELECT spread_outcome, total_outcome FROM aggregated_picks WHERE match_id=?",
            (match_id,),
        ).fetchone()
        self.assertEqual(row["spread_outcome"], "WIN")
        self.assertIsNone(row["total_outcome"])

    def test_unfinished_game_keeps_existing_outcomes(self):
        conn = sqlite_store.connect(os.path.join(tempfile.mkdtemp(), "nba.sqlite"))
        home = sqlite_store.upsert_team(conn, "LAL", "Lakers", "Los Angeles Lakers", None, 1)
        away = sqlite_store.upsert_team(conn, "BOS", "Celtics", "Boston Celtics", None, 2)
        match_id = sqlite_store.upsert_match(conn, {
            "date": "2026-12-22", "start_time": "2026-12-22T23:30:00Z",
            "home_team_id": home, "away_team_id": away, "status": "STATUS_SCHEDULED",
            "home_score": None, "away_score": None, "period_scores": None,
            "vegas_spread": -3.5, "vegas_total": 220.5,
        })
        pick_id = sqlite_store.upsert_pick(conn, {
            "match_id": match_id, "recommended_team_id": home, "confidence_score": 60,
            "spread_logic": "en", "spread_logic_zh": "zh", "line_info": "-3.5",
            "ou_pick": "OVER", "ou_line": 220.5, "ou_confidence": 55,
            "analysis_content": "a", "analysis_content_zh": "甲",
            "predicted_margin": 4.0, "predicted_total": 230.0, "created_at": "2026-12-21T00:00:00",
        })
        sqlite_store.grade_pick(conn, pick_id, "WIN", "LOSS")
        grade_picks.settle(conn)
        row = conn.execute(
            "SELECT spread_outcome, total_outcome FROM aggregated_picks WHERE match_id=?",
            (match_id,),
        ).fetchone()
        self.assertEqual(row["spread_outcome"], "WIN")
        self.assertEqual(row["total_outcome"], "LOSS")

    def test_default_total_placeholder_is_not_graded(self):
        conn = sqlite_store.connect(os.path.join(tempfile.mkdtemp(), "nba.sqlite"))
        home = sqlite_store.upsert_team(conn, "ATL", "Hawks", "Atlanta Hawks", None, 70)
        away = sqlite_store.upsert_team(conn, "HOU", "Rockets", "Houston Rockets", None, 71)
        match_id = sqlite_store.upsert_match(conn, {
            "date": "2026-10-23", "start_time": "2026-10-23T23:00:00Z",
            "home_team_id": home, "away_team_id": away, "status": "STATUS_FINISHED",
            "home_score": 114, "away_score": 121, "period_scores": None,
            "vegas_spread": 1.5, "vegas_total": 227.5,
        })
        pick_id = sqlite_store.upsert_pick(conn, {
            "match_id": match_id, "recommended_team_id": home, "confidence_score": 56,
            "spread_logic": "en", "spread_logic_zh": "zh", "line_info": "1.5",
            "ou_pick": "UNDER", "ou_line": 225.0, "ou_confidence": 66,
            "analysis_content": "a", "analysis_content_zh": "甲",
            "analysis_facts": {"projection": {"total_is_default": True, "total_line": 225.0}},
            "predicted_margin": 1.52, "predicted_total": 219.4, "created_at": "2026-10-23T00:00:00",
        })
        sqlite_store.grade_pick(conn, pick_id, "LOSS", "LOSS")
        grade_picks.settle(conn)
        row = conn.execute(
            "SELECT spread_outcome, total_outcome FROM aggregated_picks WHERE match_id=?",
            (match_id,),
        ).fetchone()
        # Saved +1.5: home lost by 7, so spread is LOSS. Default 225 total must not settle.
        self.assertEqual(row["spread_outcome"], "LOSS")
        self.assertIsNone(row["total_outcome"])

    def test_historical_placeholder_zero_with_null_win_market_is_not_graded(self):
        conn = sqlite_store.connect(os.path.join(tempfile.mkdtemp(), "nba.sqlite"))
        home = sqlite_store.upsert_team(conn, "NYK", "Knicks", "New York Knicks", None, 30)
        away = sqlite_store.upsert_team(conn, "BKN", "Nets", "Brooklyn Nets", None, 31)
        match_id = sqlite_store.upsert_match(conn, {
            "date": "2026-10-25", "start_time": "2026-10-25T23:00:00Z",
            "home_team_id": home, "away_team_id": away, "status": "STATUS_FINISHED",
            "home_score": 101, "away_score": 100, "period_scores": None,
            "vegas_spread": -5.5, "vegas_total": 220.5,
        })
        pick_id = sqlite_store.upsert_pick(conn, {
            "match_id": match_id, "recommended_team_id": home, "confidence_score": 60,
            "spread_logic": "en", "spread_logic_zh": "zh", "line_info": "0.0",
            "ou_pick": "UNDER", "ou_line": 220.5, "ou_confidence": 55,
            "analysis_content": "a", "analysis_content_zh": "甲",
            "analysis_facts": {"probability": {"win_market": None}},
            "predicted_margin": 1.0, "predicted_total": 210.0, "created_at": "2026-10-24T00:00:00",
        })
        sqlite_store.grade_pick(conn, pick_id, "WIN", "WIN")
        grade_picks.settle(conn)
        row = conn.execute(
            "SELECT spread_outcome, total_outcome FROM aggregated_picks WHERE match_id=?",
            (match_id,),
        ).fetchone()
        self.assertIsNone(row["spread_outcome"])
        self.assertEqual(row["total_outcome"], "WIN")

    def test_real_pickem_with_win_market_still_grades(self):
        conn = sqlite_store.connect(os.path.join(tempfile.mkdtemp(), "nba.sqlite"))
        home = sqlite_store.upsert_team(conn, "NYK", "Knicks", "New York Knicks", None, 30)
        away = sqlite_store.upsert_team(conn, "BKN", "Nets", "Brooklyn Nets", None, 31)
        match_id = sqlite_store.upsert_match(conn, {
            "date": "2026-10-25", "start_time": "2026-10-25T23:00:00Z",
            "home_team_id": home, "away_team_id": away, "status": "STATUS_FINISHED",
            "home_score": 101, "away_score": 100, "period_scores": None,
            "vegas_spread": -5.5, "vegas_total": 220.5,
        })
        sqlite_store.upsert_pick(conn, {
            "match_id": match_id, "recommended_team_id": home, "confidence_score": 60,
            "spread_logic": "en", "spread_logic_zh": "zh", "line_info": "0.0",
            "ou_pick": "UNDER", "ou_line": 220.5, "ou_confidence": 55,
            "analysis_content": "a", "analysis_content_zh": "甲",
            "analysis_facts": {"probability": {"win_market": 0.5}},
            "predicted_margin": 1.0, "predicted_total": 210.0, "created_at": "2026-10-24T00:00:00",
        })
        grade_picks.settle(conn)
        row = conn.execute(
            "SELECT spread_outcome FROM aggregated_picks WHERE match_id=?",
            (match_id,),
        ).fetchone()
        self.assertEqual(row["spread_outcome"], "WIN")

    def test_legacy_zero_without_facts_still_grades_as_pickem(self):
        conn = sqlite_store.connect(os.path.join(tempfile.mkdtemp(), "nba.sqlite"))
        home = sqlite_store.upsert_team(conn, "NYK", "Knicks", "New York Knicks", None, 30)
        away = sqlite_store.upsert_team(conn, "BKN", "Nets", "Brooklyn Nets", None, 31)
        match_id = sqlite_store.upsert_match(conn, {
            "date": "2026-10-25", "start_time": "2026-10-25T23:00:00Z",
            "home_team_id": home, "away_team_id": away, "status": "STATUS_FINISHED",
            "home_score": 101, "away_score": 100, "period_scores": None,
            "vegas_spread": -5.5, "vegas_total": 220.5,
        })
        sqlite_store.upsert_pick(conn, {
            "match_id": match_id, "recommended_team_id": home, "confidence_score": 60,
            "spread_logic": "en", "spread_logic_zh": "zh", "line_info": "0.0",
            "ou_pick": "UNDER", "ou_line": 220.5, "ou_confidence": 55,
            "analysis_content": "a", "analysis_content_zh": "甲",
            "predicted_margin": 1.0, "predicted_total": 210.0, "created_at": "2026-10-24T00:00:00",
        })
        grade_picks.settle(conn)
        row = conn.execute(
            "SELECT spread_outcome FROM aggregated_picks WHERE match_id=?",
            (match_id,),
        ).fetchone()
        self.assertEqual(row["spread_outcome"], "WIN")

    def test_real_225_total_without_default_flag_still_grades(self):
        conn = sqlite_store.connect(os.path.join(tempfile.mkdtemp(), "nba.sqlite"))
        home = sqlite_store.upsert_team(conn, "MIA", "Heat", "Miami Heat", None, 20)
        away = sqlite_store.upsert_team(conn, "CHA", "Hornets", "Charlotte Hornets", None, 21)
        match_id = sqlite_store.upsert_match(conn, {
            "date": "2026-10-24", "start_time": "2026-10-24T23:00:00Z",
            "home_team_id": home, "away_team_id": away, "status": "STATUS_FINISHED",
            "home_score": 110, "away_score": 120, "period_scores": None,
            "vegas_spread": 3.5, "vegas_total": 230.5,
        })
        sqlite_store.upsert_pick(conn, {
            "match_id": match_id, "recommended_team_id": home, "confidence_score": 60,
            "spread_logic": "en", "spread_logic_zh": "zh", "line_info": "3.5",
            "ou_pick": "OVER", "ou_line": 225.0, "ou_confidence": 55,
            "analysis_content": "a", "analysis_content_zh": "甲",
            "analysis_facts": {"projection": {"total_is_default": False, "total_line": 225.0}},
            "predicted_margin": 2.0, "predicted_total": 232.0, "created_at": "2026-10-23T00:00:00",
        })
        grade_picks.settle(conn)
        row = conn.execute(
            "SELECT total_outcome FROM aggregated_picks WHERE match_id=?",
            (match_id,),
        ).fetchone()
        self.assertEqual(row["total_outcome"], "WIN")

    def _count_total_win_rate_legs(self, conn):
        rows = conn.execute(
            "SELECT total_outcome FROM aggregated_picks WHERE total_outcome IN ('WIN', 'LOSS')"
        ).fetchall()
        return len(rows)

    def test_missing_facts_225_total_is_not_settled_and_clears_stale_outcome(self):
        conn = sqlite_store.connect(os.path.join(tempfile.mkdtemp(), "nba.sqlite"))
        home = sqlite_store.upsert_team(conn, "ORL", "Magic", "Orlando Magic", None, 80)
        away = sqlite_store.upsert_team(conn, "WAS", "Wizards", "Washington Wizards", None, 81)
        match_id = sqlite_store.upsert_match(conn, {
            "date": "2026-10-29", "start_time": "2026-10-29T23:00:00Z",
            "home_team_id": home, "away_team_id": away, "status": "STATUS_FINISHED",
            "home_score": 114, "away_score": 121, "period_scores": None,
            "vegas_spread": 1.5, "vegas_total": 227.5,
        })
        pick_id = sqlite_store.upsert_pick(conn, {
            "match_id": match_id, "recommended_team_id": home, "confidence_score": 56,
            "spread_logic": "en", "spread_logic_zh": "zh", "line_info": "1.5",
            "ou_pick": "UNDER", "ou_line": 225.0, "ou_confidence": 66,
            "analysis_content": "a", "analysis_content_zh": "甲",
            "predicted_margin": 1.52, "predicted_total": 219.4, "created_at": "2026-10-29T00:00:00",
        })
        sqlite_store.grade_pick(conn, pick_id, "LOSS", "LOSS")
        grade_picks.settle(conn)
        row = conn.execute(
            "SELECT spread_outcome, total_outcome FROM aggregated_picks WHERE match_id=?",
            (match_id,),
        ).fetchone()
        self.assertEqual(row["spread_outcome"], "LOSS")
        self.assertIsNone(row["total_outcome"])
        self.assertEqual(self._count_total_win_rate_legs(conn), 0)

    def test_null_total_is_default_225_is_not_settled(self):
        conn = sqlite_store.connect(os.path.join(tempfile.mkdtemp(), "nba.sqlite"))
        home = sqlite_store.upsert_team(conn, "TOR", "Raptors", "Toronto Raptors", None, 86)
        away = sqlite_store.upsert_team(conn, "IND", "Pacers", "Indiana Pacers", None, 87)
        match_id = sqlite_store.upsert_match(conn, {
            "date": "2026-11-01", "start_time": "2026-11-01T23:00:00Z",
            "home_team_id": home, "away_team_id": away, "status": "STATUS_FINISHED",
            "home_score": 110, "away_score": 120, "period_scores": None,
            "vegas_spread": 3.5, "vegas_total": 230.5,
        })
        pick_id = sqlite_store.upsert_pick(conn, {
            "match_id": match_id, "recommended_team_id": home, "confidence_score": 60,
            "spread_logic": "en", "spread_logic_zh": "zh", "line_info": "3.5",
            "ou_pick": "OVER", "ou_line": 225.0, "ou_confidence": 55,
            "analysis_content": "a", "analysis_content_zh": "甲",
            "analysis_facts": {"projection": {"total_is_default": None}},
            "predicted_margin": 2.0, "predicted_total": 232.0, "created_at": "2026-11-01T00:00:00",
        })
        sqlite_store.grade_pick(conn, pick_id, "LOSS", "WIN")
        grade_picks.settle(conn)
        row = conn.execute(
            "SELECT total_outcome FROM aggregated_picks WHERE match_id=?",
            (match_id,),
        ).fetchone()
        self.assertIsNone(row["total_outcome"])
        self.assertEqual(self._count_total_win_rate_legs(conn), 0)

    def test_facts_without_total_is_default_225_is_conservatively_not_settled(self):
        conn = sqlite_store.connect(os.path.join(tempfile.mkdtemp(), "nba.sqlite"))
        home = sqlite_store.upsert_team(conn, "MIN", "Wolves", "Minnesota Timberwolves", None, 82)
        away = sqlite_store.upsert_team(conn, "DEN", "Nuggets", "Denver Nuggets", None, 83)
        match_id = sqlite_store.upsert_match(conn, {
            "date": "2026-10-30", "start_time": "2026-10-30T23:00:00Z",
            "home_team_id": home, "away_team_id": away, "status": "STATUS_FINISHED",
            "home_score": 110, "away_score": 120, "period_scores": None,
            "vegas_spread": 3.5, "vegas_total": 230.5,
        })
        pick_id = sqlite_store.upsert_pick(conn, {
            "match_id": match_id, "recommended_team_id": home, "confidence_score": 60,
            "spread_logic": "en", "spread_logic_zh": "zh", "line_info": "3.5",
            "ou_pick": "OVER", "ou_line": 225.0, "ou_confidence": 55,
            "analysis_content": "a", "analysis_content_zh": "甲",
            "analysis_facts": {"projection": {"total_line": 225.0}},
            "predicted_margin": 2.0, "predicted_total": 232.0, "created_at": "2026-10-30T00:00:00",
        })
        sqlite_store.grade_pick(conn, pick_id, "LOSS", "WIN")
        grade_picks.settle(conn)
        row = conn.execute(
            "SELECT total_outcome FROM aggregated_picks WHERE match_id=?",
            (match_id,),
        ).fetchone()
        self.assertIsNone(row["total_outcome"])
        self.assertEqual(self._count_total_win_rate_legs(conn), 0)

    def test_minimal_marker_false_225_total_is_settled(self):
        conn = sqlite_store.connect(os.path.join(tempfile.mkdtemp(), "nba.sqlite"))
        home = sqlite_store.upsert_team(conn, "MIA", "Heat", "Miami Heat", None, 20)
        away = sqlite_store.upsert_team(conn, "CHA", "Hornets", "Charlotte Hornets", None, 21)
        match_id = sqlite_store.upsert_match(conn, {
            "date": "2026-10-24", "start_time": "2026-10-24T23:00:00Z",
            "home_team_id": home, "away_team_id": away, "status": "STATUS_FINISHED",
            "home_score": 110, "away_score": 120, "period_scores": None,
            "vegas_spread": 3.5, "vegas_total": 230.5,
        })
        sqlite_store.upsert_pick(conn, {
            "match_id": match_id, "recommended_team_id": home, "confidence_score": 60,
            "spread_logic": "en", "spread_logic_zh": "zh", "line_info": "3.5",
            "ou_pick": "OVER", "ou_line": 225.0, "ou_confidence": 55,
            "analysis_content": "a", "analysis_content_zh": "甲",
            "analysis_facts": {"projection": {"total_is_default": False}},
            "predicted_margin": 2.0, "predicted_total": 232.0, "created_at": "2026-10-23T00:00:00",
        })
        grade_picks.settle(conn)
        row = conn.execute(
            "SELECT total_outcome FROM aggregated_picks WHERE match_id=?",
            (match_id,),
        ).fetchone()
        self.assertEqual(row["total_outcome"], "WIN")

    def test_minimal_marker_true_225_total_is_not_settled(self):
        conn = sqlite_store.connect(os.path.join(tempfile.mkdtemp(), "nba.sqlite"))
        home = sqlite_store.upsert_team(conn, "ATL", "Hawks", "Atlanta Hawks", None, 70)
        away = sqlite_store.upsert_team(conn, "HOU", "Rockets", "Houston Rockets", None, 71)
        match_id = sqlite_store.upsert_match(conn, {
            "date": "2026-10-23", "start_time": "2026-10-23T23:00:00Z",
            "home_team_id": home, "away_team_id": away, "status": "STATUS_FINISHED",
            "home_score": 114, "away_score": 121, "period_scores": None,
            "vegas_spread": 1.5, "vegas_total": 227.5,
        })
        pick_id = sqlite_store.upsert_pick(conn, {
            "match_id": match_id, "recommended_team_id": home, "confidence_score": 56,
            "spread_logic": "en", "spread_logic_zh": "zh", "line_info": "1.5",
            "ou_pick": "UNDER", "ou_line": 225.0, "ou_confidence": 66,
            "analysis_content": "a", "analysis_content_zh": "甲",
            "analysis_facts": {"projection": {"total_is_default": True}},
            "predicted_margin": 1.52, "predicted_total": 219.4, "created_at": "2026-10-23T00:00:00",
        })
        sqlite_store.grade_pick(conn, pick_id, "LOSS", "LOSS")
        grade_picks.settle(conn)
        row = conn.execute(
            "SELECT total_outcome FROM aggregated_picks WHERE match_id=?",
            (match_id,),
        ).fetchone()
        self.assertIsNone(row["total_outcome"])

    def test_missing_facts_226_5_total_still_settles(self):
        conn = sqlite_store.connect(os.path.join(tempfile.mkdtemp(), "nba.sqlite"))
        home = sqlite_store.upsert_team(conn, "GSW", "Warriors", "Golden State Warriors", None, 84)
        away = sqlite_store.upsert_team(conn, "LAC", "Clippers", "Los Angeles Clippers", None, 85)
        match_id = sqlite_store.upsert_match(conn, {
            "date": "2026-10-31", "start_time": "2026-10-31T23:00:00Z",
            "home_team_id": home, "away_team_id": away, "status": "STATUS_FINISHED",
            "home_score": 110, "away_score": 120, "period_scores": None,
            "vegas_spread": 3.5, "vegas_total": 230.5,
        })
        sqlite_store.upsert_pick(conn, {
            "match_id": match_id, "recommended_team_id": home, "confidence_score": 60,
            "spread_logic": "en", "spread_logic_zh": "zh", "line_info": "3.5",
            "ou_pick": "OVER", "ou_line": 226.5, "ou_confidence": 55,
            "analysis_content": "a", "analysis_content_zh": "甲",
            "predicted_margin": 2.0, "predicted_total": 232.0, "created_at": "2026-10-31T00:00:00",
        })
        grade_picks.settle(conn)
        row = conn.execute(
            "SELECT total_outcome FROM aggregated_picks WHERE match_id=?",
            (match_id,),
        ).fetchone()
        self.assertEqual(row["total_outcome"], "WIN")
        self.assertEqual(self._count_total_win_rate_legs(conn), 1)

    def test_away_cover_grades_as_away(self):
        conn = sqlite_store.connect(os.path.join(tempfile.mkdtemp(), "nba.sqlite"))
        home = sqlite_store.upsert_team(conn, "LAL", "Lakers", "Los Angeles Lakers", None, 1)
        away = sqlite_store.upsert_team(conn, "BOS", "Celtics", "Boston Celtics", None, 2)
        match_id = sqlite_store.upsert_match(conn, {
            "date": "2026-11-02", "start_time": "2026-11-02T23:00:00Z",
            "home_team_id": home, "away_team_id": away, "status": "STATUS_FINISHED",
            "home_score": 100, "away_score": 110, "period_scores": None,
            "vegas_spread": -3.5, "vegas_total": 220.5,
        })
        sqlite_store.upsert_pick(conn, {
            "match_id": match_id, "recommended_team_id": away, "confidence_score": 60,
            "spread_logic": "en", "spread_logic_zh": "zh", "line_info": "-3.5",
            "ou_pick": "OVER", "ou_line": 220.5, "ou_confidence": 55,
            "analysis_content": "a", "analysis_content_zh": "甲",
            "predicted_margin": -6.0, "predicted_total": 230.0, "created_at": "2026-11-01T00:00:00",
        })
        grade_picks.settle(conn)
        row = conn.execute(
            "SELECT spread_outcome, total_outcome FROM aggregated_picks WHERE match_id=?",
            (match_id,),
        ).fetchone()
        # Home lost by 10 vs -3.5: away covers. Combined 210 vs 220.5 OVER is a loss.
        self.assertEqual(row["spread_outcome"], "WIN")
        self.assertEqual(row["total_outcome"], "LOSS")

    def test_recommended_team_not_in_match_does_not_settle_spread(self):
        conn = sqlite_store.connect(os.path.join(tempfile.mkdtemp(), "nba.sqlite"))
        home = sqlite_store.upsert_team(conn, "LAL", "Lakers", "Los Angeles Lakers", None, 1)
        away = sqlite_store.upsert_team(conn, "BOS", "Celtics", "Boston Celtics", None, 2)
        other = sqlite_store.upsert_team(conn, "NYK", "Knicks", "New York Knicks", None, 3)
        match_id = sqlite_store.upsert_match(conn, {
            "date": "2026-11-03", "start_time": "2026-11-03T23:00:00Z",
            "home_team_id": home, "away_team_id": away, "status": "STATUS_FINISHED",
            "home_score": 110, "away_score": 100, "period_scores": None,
            "vegas_spread": -3.5, "vegas_total": 220.5,
        })
        sqlite_store.upsert_pick(conn, {
            "match_id": match_id, "recommended_team_id": other, "confidence_score": 60,
            "spread_logic": "en", "spread_logic_zh": "zh", "line_info": "-3.5",
            "ou_pick": "OVER", "ou_line": 220.5, "ou_confidence": 55,
            "analysis_content": "a", "analysis_content_zh": "甲",
            "predicted_margin": 4.0, "predicted_total": 230.0, "created_at": "2026-11-02T00:00:00",
        })
        grade_picks.settle(conn)
        row = conn.execute(
            "SELECT spread_outcome, total_outcome FROM aggregated_picks WHERE match_id=?",
            (match_id,),
        ).fetchone()
        self.assertIsNone(row["spread_outcome"])
        self.assertEqual(row["total_outcome"], "LOSS")

    def test_regrade_clears_spread_when_recommended_team_not_in_match(self):
        conn = sqlite_store.connect(os.path.join(tempfile.mkdtemp(), "nba.sqlite"))
        home = sqlite_store.upsert_team(conn, "LAL", "Lakers", "Los Angeles Lakers", None, 1)
        away = sqlite_store.upsert_team(conn, "BOS", "Celtics", "Boston Celtics", None, 2)
        other = sqlite_store.upsert_team(conn, "NYK", "Knicks", "New York Knicks", None, 3)
        match_id = sqlite_store.upsert_match(conn, {
            "date": "2026-11-04", "start_time": "2026-11-04T23:00:00Z",
            "home_team_id": home, "away_team_id": away, "status": "STATUS_FINISHED",
            "home_score": 110, "away_score": 100, "period_scores": None,
            "vegas_spread": -3.5, "vegas_total": 220.5,
        })
        pick_id = sqlite_store.upsert_pick(conn, {
            "match_id": match_id, "recommended_team_id": other, "confidence_score": 60,
            "spread_logic": "en", "spread_logic_zh": "zh", "line_info": "-3.5",
            "ou_pick": "OVER", "ou_line": 220.5, "ou_confidence": 55,
            "analysis_content": "a", "analysis_content_zh": "甲",
            "predicted_margin": 4.0, "predicted_total": 230.0, "created_at": "2026-11-03T00:00:00",
        })
        sqlite_store.grade_pick(conn, pick_id, "WIN", "WIN")
        grade_picks.settle(conn)
        row = conn.execute(
            "SELECT spread_outcome, total_outcome FROM aggregated_picks WHERE match_id=?",
            (match_id,),
        ).fetchone()
        self.assertIsNone(row["spread_outcome"])
        self.assertEqual(row["total_outcome"], "LOSS")

    def test_regrade_clears_loss_spread_when_recommended_team_not_in_match(self):
        conn = sqlite_store.connect(os.path.join(tempfile.mkdtemp(), "nba.sqlite"))
        home = sqlite_store.upsert_team(conn, "LAL", "Lakers", "Los Angeles Lakers", None, 1)
        away = sqlite_store.upsert_team(conn, "BOS", "Celtics", "Boston Celtics", None, 2)
        other = sqlite_store.upsert_team(conn, "NYK", "Knicks", "New York Knicks", None, 3)
        match_id = sqlite_store.upsert_match(conn, {
            "date": "2026-11-05", "start_time": "2026-11-05T23:00:00Z",
            "home_team_id": home, "away_team_id": away, "status": "STATUS_FINISHED",
            "home_score": 110, "away_score": 100, "period_scores": None,
            "vegas_spread": -3.5, "vegas_total": 220.5,
        })
        pick_id = sqlite_store.upsert_pick(conn, {
            "match_id": match_id, "recommended_team_id": other, "confidence_score": 60,
            "spread_logic": "en", "spread_logic_zh": "zh", "line_info": "-3.5",
            "ou_pick": "UNDER", "ou_line": 220.5, "ou_confidence": 55,
            "analysis_content": "a", "analysis_content_zh": "甲",
            "predicted_margin": 4.0, "predicted_total": 210.0, "created_at": "2026-11-04T00:00:00",
        })
        sqlite_store.grade_pick(conn, pick_id, "LOSS", "LOSS")
        grade_picks.settle(conn)
        row = conn.execute(
            "SELECT spread_outcome, total_outcome FROM aggregated_picks WHERE match_id=?",
            (match_id,),
        ).fetchone()
        self.assertIsNone(row["spread_outcome"])
        self.assertEqual(row["total_outcome"], "WIN")


if __name__ == "__main__":
    unittest.main()
