import os
import sys
import tempfile
import unittest
from datetime import datetime, timezone

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import pipeline_rules
import sqlite_store


UTC = timezone.utc


def _match(**overrides):
    row = {
        "id": 1,
        "date": "2026-12-22",
        "start_time": "2026-12-22T23:30Z",
        "status": "STATUS_SCHEDULED",
        "home_team_id": 10,
        "away_team_id": 20,
        "vegas_spread": -3.5,
        "vegas_total": 224.5,
    }
    row.update(overrides)
    return row


class LockWindowTests(unittest.TestCase):
    def test_game_day_two_hours_before_tip_is_updatable(self):
        now = datetime(2026, 12, 22, 21, 30, tzinfo=UTC)
        self.assertTrue(pipeline_rules.is_pick_updatable(_match(), now, lock_minutes=15))

    def test_inside_lock_window_is_not_updatable(self):
        now = datetime(2026, 12, 22, 23, 20, tzinfo=UTC)
        self.assertFalse(pipeline_rules.is_pick_updatable(_match(), now, lock_minutes=15))

    def test_after_tip_is_not_updatable(self):
        now = datetime(2026, 12, 22, 23, 31, tzinfo=UTC)
        self.assertFalse(pipeline_rules.is_pick_updatable(_match(), now, lock_minutes=15))

    def test_in_progress_and_finished_are_not_updatable(self):
        now = datetime(2026, 12, 22, 21, 30, tzinfo=UTC)
        self.assertFalse(
            pipeline_rules.is_pick_updatable(_match(status="STATUS_IN_PROGRESS"), now)
        )
        self.assertFalse(
            pipeline_rules.is_pick_updatable(_match(status="STATUS_FINAL"), now)
        )
        self.assertFalse(
            pipeline_rules.is_pick_updatable(_match(status="STATUS_FINISHED"), now)
        )
        self.assertFalse(pipeline_rules.is_pick_updatable(_match(status="Final"), now))

    def test_missing_start_time_is_conservatively_locked(self):
        now = datetime(2026, 12, 22, 12, 0, tzinfo=UTC)
        self.assertFalse(
            pipeline_rules.is_pick_updatable(_match(start_time=None), now, lock_minutes=15)
        )
        self.assertFalse(
            pipeline_rules.is_pick_updatable(_match(start_time="not-a-time"), now)
        )

    def test_candidate_dates_include_today_after_utc_midnight(self):
        now = datetime(2026, 12, 22, 3, 10, 0, 123456, tzinfo=UTC)
        start, end = pipeline_rules.candidate_date_bounds(now, predict_days=1)
        self.assertLessEqual(start, "2026-12-22")
        self.assertGreater(end, "2026-12-22")
        self.assertLessEqual(start, "2026-12-21")

    def test_sqlite_candidates_include_same_day_pre_tip_games(self):
        path = os.path.join(tempfile.mkdtemp(), "nba.sqlite")
        conn = sqlite_store.connect(path)
        home = sqlite_store.upsert_team(conn, "LAL", "Lakers", "Los Angeles Lakers", None, 1)
        away = sqlite_store.upsert_team(conn, "BOS", "Celtics", "Boston Celtics", None, 2)
        sqlite_store.upsert_match(conn, {
            "date": "2026-12-22",
            "start_time": "2026-12-22T23:30Z",
            "home_team_id": home,
            "away_team_id": away,
            "status": "STATUS_SCHEDULED",
            "home_score": None,
            "away_score": None,
            "period_scores": None,
            "vegas_spread": -3.5,
            "vegas_total": 224.5,
        })
        now = datetime(2026, 12, 22, 21, 30, tzinfo=UTC)
        rows = pipeline_rules.updatable_matches(conn, now, predict_days=1, lock_minutes=15)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["date"], "2026-12-22")

        locked_now = datetime(2026, 12, 22, 23, 20, tzinfo=UTC)
        self.assertEqual(
            pipeline_rules.updatable_matches(conn, locked_now, predict_days=1, lock_minutes=15),
            [],
        )


class MarketLineTests(unittest.TestCase):
    def test_missing_spread_does_not_publish_spread_pick(self):
        fields = pipeline_rules.spread_pick_fields(
            raw_spread=None,
            pred_margin=6.0,
            home_team_id=10,
            away_team_id=20,
            spread_confidence=72,
            ou_confidence=58,
        )
        self.assertIsNone(fields["recommended_team_id"])
        self.assertEqual(fields["line_info"], "")
        self.assertNotEqual(fields["confidence_score"], 72)

    def test_real_zero_spread_still_publishes_pick(self):
        fields = pipeline_rules.spread_pick_fields(
            raw_spread=0.0,
            pred_margin=2.0,
            home_team_id=10,
            away_team_id=20,
            spread_confidence=70,
            ou_confidence=55,
        )
        self.assertEqual(fields["recommended_team_id"], 10)
        self.assertEqual(fields["line_info"], "0.0")
        self.assertEqual(fields["confidence_score"], 70)

    def test_missing_total_does_not_publish_total_pick(self):
        fields = pipeline_rules.total_pick_fields(raw_total=None, pred_total=230.0)
        self.assertIsNone(fields["ou_pick"])
        self.assertIsNone(fields["ou_line"])
        self.assertIsNone(fields["ou_confidence"])

    def test_real_total_publishes_pick(self):
        fields = pipeline_rules.total_pick_fields(raw_total=224.5, pred_total=230.0)
        self.assertEqual(fields["ou_pick"], "OVER")
        self.assertEqual(fields["ou_line"], 224.5)
        self.assertIsNotNone(fields["ou_confidence"])

    def test_spread_and_total_are_independent(self):
        spread = pipeline_rules.spread_pick_fields(
            raw_spread=None,
            pred_margin=4.0,
            home_team_id=10,
            away_team_id=20,
            spread_confidence=66,
            ou_confidence=61,
        )
        total = pipeline_rules.total_pick_fields(raw_total=219.5, pred_total=210.0)
        self.assertIsNone(spread["recommended_team_id"])
        self.assertEqual(total["ou_pick"], "UNDER")
        self.assertEqual(total["ou_line"], 219.5)

        spread = pipeline_rules.spread_pick_fields(
            raw_spread=-4.5,
            pred_margin=6.0,
            home_team_id=10,
            away_team_id=20,
            spread_confidence=66,
            ou_confidence=None,
        )
        total = pipeline_rules.total_pick_fields(raw_total=None, pred_total=210.0)
        self.assertEqual(spread["recommended_team_id"], 10)
        self.assertEqual(spread["line_info"], "-4.5")
        self.assertIsNone(total["ou_pick"])

    def test_line_appearing_later_can_publish(self):
        missing = pipeline_rules.spread_pick_fields(
            raw_spread=None,
            pred_margin=3.0,
            home_team_id=10,
            away_team_id=20,
            spread_confidence=64,
            ou_confidence=52,
        )
        later = pipeline_rules.spread_pick_fields(
            raw_spread=-1.5,
            pred_margin=3.0,
            home_team_id=10,
            away_team_id=20,
            spread_confidence=64,
            ou_confidence=52,
        )
        self.assertIsNone(missing["recommended_team_id"])
        self.assertEqual(later["recommended_team_id"], 10)
        self.assertEqual(later["line_info"], "-1.5")

        missing_total = pipeline_rules.total_pick_fields(raw_total=None, pred_total=228.0)
        later_total = pipeline_rules.total_pick_fields(raw_total=221.5, pred_total=228.0)
        self.assertIsNone(missing_total["ou_pick"])
        self.assertEqual(later_total["ou_pick"], "OVER")
        self.assertEqual(later_total["ou_line"], 221.5)

    def test_policy_b_still_writes_recommended_team_without_publishing_line(self):
        os.environ.pop("SPREAD_POLICY_B_DISABLE", None)
        fields = pipeline_rules.spread_pick_fields(
            raw_spread=-14.5,
            pred_margin=-2.0,
            home_team_id=10,
            away_team_id=20,
            spread_confidence=80,
            ou_confidence=57,
            policy_b_disable=False,
            policy_b_min_abs_line=12.0,
        )
        self.assertEqual(fields["recommended_team_id"], 20)
        self.assertEqual(fields["line_info"], "")
        self.assertTrue(fields["withhold_spread"])
        self.assertEqual(fields["confidence_score"], 57)

    def test_historical_placeholder_zero_with_null_win_market_is_missing(self):
        self.assertTrue(
            pipeline_rules.historical_missing_spread(
                "0.0",
                {"probability": {"win_market": None}},
            )
        )

    def test_real_pickem_with_win_market_is_not_historical_missing(self):
        self.assertFalse(
            pipeline_rules.historical_missing_spread(
                "0.0",
                {"probability": {"win_market": 0.5}},
            )
        )

    def test_legacy_zero_without_facts_is_not_historical_missing(self):
        self.assertFalse(pipeline_rules.historical_missing_spread("0.0", None))
        self.assertFalse(pipeline_rules.historical_missing_spread("0.0", {}))
        self.assertFalse(
            pipeline_rules.historical_missing_spread("0.0", {"projection": {}})
        )

    def test_nonzero_line_with_null_win_market_is_not_historical_missing(self):
        self.assertFalse(
            pipeline_rules.historical_missing_spread(
                "-3.5",
                {"probability": {"win_market": None}},
            )
        )

    def test_missing_facts_225_is_historical_default_total(self):
        self.assertTrue(pipeline_rules.historical_default_total(225.0, None))
        self.assertTrue(pipeline_rules.historical_default_total("225.0", None))
        self.assertTrue(pipeline_rules.historical_default_total(225.0, "not-json"))

    def test_facts_without_total_is_default_225_is_historical_default_total(self):
        self.assertTrue(
            pipeline_rules.historical_default_total(225.0, {"projection": {"total_line": 225.0}})
        )
        self.assertTrue(pipeline_rules.historical_default_total(225.0, {"probability": {}}))

    def test_explicit_false_total_is_default_keeps_real_225(self):
        self.assertFalse(
            pipeline_rules.historical_default_total(
                225.0,
                {"projection": {"total_is_default": False, "total_line": 225.0}},
            )
        )
        self.assertFalse(
            pipeline_rules.historical_default_total(
                225.0,
                '{"projection": {"total_is_default": false, "total_line": 225.0}}',
            )
        )

    def test_explicit_true_total_is_default_is_placeholder(self):
        self.assertTrue(
            pipeline_rules.historical_default_total(
                225.0,
                {"projection": {"total_is_default": True, "total_line": 225.0}},
            )
        )

    def test_null_total_is_default_225_is_historical_default_total(self):
        self.assertTrue(
            pipeline_rules.historical_default_total(
                225.0,
                {"projection": {"total_is_default": None}},
            )
        )
        self.assertTrue(
            pipeline_rules.historical_default_total(
                225.0,
                '{"projection": {"total_is_default": null}}',
            )
        )

    def test_missing_facts_non_225_is_not_historical_default_total(self):
        self.assertFalse(pipeline_rules.historical_default_total(226.5, None))
        self.assertFalse(pipeline_rules.historical_default_total(224.5, None))

    def test_minimal_marker_false_keeps_real_225(self):
        self.assertFalse(
            pipeline_rules.historical_default_total(
                225.0,
                {"projection": {"total_is_default": False}},
            )
        )

    def test_minimal_marker_true_is_placeholder(self):
        self.assertTrue(
            pipeline_rules.historical_default_total(
                225.0,
                {"projection": {"total_is_default": True}},
            )
        )

    def test_minimal_marker_does_not_trigger_historical_missing_spread(self):
        self.assertFalse(
            pipeline_rules.historical_missing_spread(
                "0.0",
                {"projection": {"total_is_default": False}},
            )
        )

    def test_insight_failure_marker_is_true_only_when_no_real_total(self):
        real = pipeline_rules.total_pick_fields(raw_total=225.0, pred_total=230.0)
        missing = pipeline_rules.total_pick_fields(raw_total=None, pred_total=230.0)
        self.assertEqual(real["ou_line"], 225.0)
        self.assertIs(real["ou_line"] is None, False)
        self.assertIsNone(missing["ou_line"])
        self.assertEqual(
            pipeline_rules.insight_failure_analysis_facts(real["ou_line"] is None),
            {"projection": {"total_is_default": False}},
        )
        self.assertEqual(
            pipeline_rules.insight_failure_analysis_facts(missing["ou_line"] is None),
            {"projection": {"total_is_default": True}},
        )

    def test_lock_minutes_env_override(self):
        old = os.environ.get("PICK_LOCK_MINUTES")
        os.environ["PICK_LOCK_MINUTES"] = "30"
        try:
            self.assertEqual(pipeline_rules.lock_minutes(), 30)
            now = datetime(2026, 12, 22, 23, 5, tzinfo=UTC)
            self.assertFalse(pipeline_rules.is_pick_updatable(_match(), now))
        finally:
            if old is None:
                os.environ.pop("PICK_LOCK_MINUTES", None)
            else:
                os.environ["PICK_LOCK_MINUTES"] = old


class UpsertClearsStalePickTests(unittest.TestCase):
    def test_missing_line_clears_previous_recommendation_before_lock(self):
        path = os.path.join(tempfile.mkdtemp(), "nba.sqlite")
        conn = sqlite_store.connect(path)
        home = sqlite_store.upsert_team(conn, "LAL", "Lakers", "Los Angeles Lakers", None, 1)
        away = sqlite_store.upsert_team(conn, "BOS", "Celtics", "Boston Celtics", None, 2)
        match_id = sqlite_store.upsert_match(conn, {
            "date": "2026-12-22",
            "start_time": "2026-12-22T23:30Z",
            "home_team_id": home,
            "away_team_id": away,
            "status": "STATUS_SCHEDULED",
            "home_score": None,
            "away_score": None,
            "period_scores": None,
            "vegas_spread": -3.5,
            "vegas_total": 224.5,
        })
        sqlite_store.upsert_pick(conn, {
            "match_id": match_id,
            "recommended_team_id": home,
            "confidence_score": 70,
            "spread_logic": "en",
            "spread_logic_zh": "zh",
            "line_info": "-3.5",
            "ou_pick": "OVER",
            "ou_line": 224.5,
            "ou_confidence": 55,
            "analysis_content": "a",
            "analysis_content_zh": "甲",
            "predicted_margin": 4.0,
            "predicted_total": 230.0,
            "created_at": "2026-12-22T12:00:00",
        })
        cleared = pipeline_rules.spread_pick_fields(
            raw_spread=None,
            pred_margin=4.0,
            home_team_id=home,
            away_team_id=away,
            spread_confidence=70,
            ou_confidence=None,
        )
        total = pipeline_rules.total_pick_fields(raw_total=None, pred_total=230.0)
        sqlite_store.upsert_pick(conn, {
            "match_id": match_id,
            "recommended_team_id": cleared["recommended_team_id"],
            "confidence_score": cleared["confidence_score"],
            "spread_logic": cleared["spread_logic"],
            "spread_logic_zh": cleared["spread_logic_zh"],
            "line_info": cleared["line_info"],
            "ou_pick": total["ou_pick"],
            "ou_line": total["ou_line"],
            "ou_confidence": total["ou_confidence"],
            "analysis_content": "a",
            "analysis_content_zh": "甲",
            "predicted_margin": 4.0,
            "predicted_total": 230.0,
            "created_at": "2026-12-22T18:00:00",
        })
        row = conn.execute(
            "SELECT recommended_team_id, line_info, ou_pick, ou_line, ou_confidence FROM aggregated_picks"
        ).fetchone()
        self.assertIsNone(row["recommended_team_id"])
        self.assertEqual(row["line_info"], "")
        self.assertIsNone(row["ou_pick"])
        self.assertIsNone(row["ou_line"])
        self.assertIsNone(row["ou_confidence"])


if __name__ == "__main__":
    unittest.main()
