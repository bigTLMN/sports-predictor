import os
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from unittest.mock import patch

import pandas as pd

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ["NBA_SQLITE_PATH"] = os.path.join(tempfile.mkdtemp(), "nba.sqlite")

import sqlite_store  # noqa: E402

UTC = timezone.utc


class AggregateLeagueCutoffTests(unittest.TestCase):
    def setUp(self):
        self.db_path = os.path.join(tempfile.mkdtemp(), "nba.sqlite")
        self.conn = sqlite_store.connect(self.db_path)
        self.cle = sqlite_store.upsert_team(self.conn, "CLE", "Cavaliers", "Cleveland Cavaliers", None, 1610612739)
        self.nyk = sqlite_store.upsert_team(self.conn, "NYK", "Knicks", "New York Knicks", None, 1610612752)
        self.bos = sqlite_store.upsert_team(self.conn, "BOS", "Celtics", "Boston Celtics", None, 1610612738)
        sqlite_store.upsert_match(self.conn, {
            "date": "2026-12-21T23:00:00Z",
            "start_time": "2026-12-21T23:00:00Z",
            "home_team_id": self.cle,
            "away_team_id": self.nyk,
            "status": "STATUS_SCHEDULED",
            "home_score": None,
            "away_score": None,
            "period_scores": None,
            "vegas_spread": -4.5,
            "vegas_total": 218.5,
        })
        sqlite_store.upsert_match(self.conn, {
            "date": "2026-12-22T19:30:00Z",
            "start_time": "2026-12-22T19:30:00Z",
            "home_team_id": self.cle,
            "away_team_id": self.bos,
            "status": "STATUS_SCHEDULED",
            "home_score": None,
            "away_score": None,
            "period_scores": None,
            "vegas_spread": -3.5,
            "vegas_total": 220.5,
        })

    def test_run_uses_each_match_date_as_league_context_cutoff(self):
        import aggregate_picks

        frozen_now = datetime(2026, 12, 21, 15, 0, tzinfo=UTC)
        today_iso = frozen_now.strftime("%Y-%m-%d")

        class FrozenDateTime(datetime):
            @classmethod
            def now(cls, tz=None):
                if tz is None:
                    return frozen_now.replace(tzinfo=None)
                return frozen_now.astimezone(tz)

            @classmethod
            def utcnow(cls):
                return frozen_now.replace(tzinfo=None)

        stats = {
            1610612739: {"rolling_5_win_rate": 0.6},
            1610612752: {"rolling_5_win_rate": 0.5},
            1610612738: {"rolling_5_win_rate": 0.7},
        }
        runtime = {
            "artifact": {"model_version": "test"},
            "history": pd.DataFrame(),
            "state": None,
            "player_stats": {},
        }
        team_logs = pd.DataFrame()
        league_calls = []
        captured_leagues = []

        def fake_league_context(logs, games=10, as_of_date=None):
            league_calls.append(as_of_date)
            return {"teams": 1, "avg": {}, "rank": {}, "as_of": as_of_date}

        def fake_build_insight(ctx):
            captured_leagues.append(ctx.get("league") or {})
            return ("en", "zh", {"form": {}})

        with patch.object(aggregate_picks, "datetime", FrozenDateTime), \
             patch.object(aggregate_picks.sqlite_store, "connect", return_value=self.conn), \
             patch.object(aggregate_picks, "get_latest_stats", return_value=stats), \
             patch.object(aggregate_picks, "load_schedule_for_b2b", return_value=pd.DataFrame(columns=["teamId", "gameDateTimeEst"])), \
             patch.object(aggregate_picks, "_load_bplus_runtime", return_value=runtime), \
             patch.object(aggregate_picks.insight_writer, "load_team_logs", return_value=team_logs), \
             patch.object(aggregate_picks.insight_writer, "league_context", side_effect=fake_league_context), \
             patch.object(aggregate_picks.insight_writer, "historical_effects", return_value={}), \
             patch.object(aggregate_picks.insight_writer, "season_ranks", return_value={}), \
             patch.object(aggregate_picks.insight_writer, "line_sigmas", return_value={}), \
             patch.object(aggregate_picks.insight_writer, "model_record", return_value={}), \
             patch.object(aggregate_picks.insight_writer, "build_insight", side_effect=fake_build_insight), \
             patch.object(aggregate_picks.bplus_model, "build_state_before", return_value={}), \
             patch.object(aggregate_picks.bplus_model, "build_pregame_features_from_state", return_value={}), \
             patch.object(
                 aggregate_picks.bplus_model,
                 "predict_bplus",
                 return_value={"pred_margin": 4.0, "pred_total": 220.0, "spread_confidence": 60, "ou_confidence": 55},
             ), \
             patch.object(
                 aggregate_picks.nba_injury_report,
                 "get_pregame_injuries",
                 return_value={
                     "injury_source": "fallback_unavailable",
                     "home_out_players": [],
                     "away_out_players": [],
                     "home_out_gs": 0.0,
                     "away_out_gs": 0.0,
                     "home_ret_gs": 0.0,
                     "away_ret_gs": 0.0,
                 },
             ):
            aggregate_picks.run()

        self.assertEqual(len(captured_leagues), 2)
        self.assertEqual([league["profile"]["as_of"] for league in captured_leagues], ["2026-12-21", "2026-12-22"])
        self.assertEqual(league_calls, ["2026-12-21", "2026-12-22"])
        self.assertNotEqual(league_calls[1], today_iso)

    def test_league_context_failure_falls_back_without_aborting_batch(self):
        import aggregate_picks

        frozen_now = datetime(2026, 12, 21, 15, 0, tzinfo=UTC)

        class FrozenDateTime(datetime):
            @classmethod
            def now(cls, tz=None):
                if tz is None:
                    return frozen_now.replace(tzinfo=None)
                return frozen_now.astimezone(tz)

            @classmethod
            def utcnow(cls):
                return frozen_now.replace(tzinfo=None)

        stats = {
            1610612739: {"rolling_5_win_rate": 0.6},
            1610612752: {"rolling_5_win_rate": 0.5},
            1610612738: {"rolling_5_win_rate": 0.7},
        }
        runtime = {
            "artifact": {"model_version": "test"},
            "history": pd.DataFrame(),
            "state": None,
            "player_stats": {},
        }
        captured_leagues = []

        def boom(logs, games=10, as_of_date=None):
            raise RuntimeError("league ranks unavailable")

        def fake_build_insight(ctx):
            captured_leagues.append(ctx.get("league") or {})
            return ("en", "zh", {"form": {}})

        with patch.object(aggregate_picks, "datetime", FrozenDateTime), \
             patch.object(aggregate_picks.sqlite_store, "connect", return_value=self.conn), \
             patch.object(aggregate_picks, "get_latest_stats", return_value=stats), \
             patch.object(aggregate_picks, "load_schedule_for_b2b", return_value=pd.DataFrame(columns=["teamId", "gameDateTimeEst"])), \
             patch.object(aggregate_picks, "_load_bplus_runtime", return_value=runtime), \
             patch.object(aggregate_picks.insight_writer, "load_team_logs", return_value=pd.DataFrame()), \
             patch.object(aggregate_picks.insight_writer, "league_context", side_effect=boom), \
             patch.object(aggregate_picks.insight_writer, "historical_effects", return_value={"home_n": 3}), \
             patch.object(aggregate_picks.insight_writer, "season_ranks", return_value={"teams": 2}), \
             patch.object(aggregate_picks.insight_writer, "line_sigmas", return_value={"spread": 12.0}), \
             patch.object(aggregate_picks.insight_writer, "model_record", return_value={}), \
             patch.object(aggregate_picks.insight_writer, "build_insight", side_effect=fake_build_insight), \
             patch.object(aggregate_picks.bplus_model, "build_state_before", return_value={}), \
             patch.object(aggregate_picks.bplus_model, "build_pregame_features_from_state", return_value={}), \
             patch.object(
                 aggregate_picks.bplus_model,
                 "predict_bplus",
                 return_value={"pred_margin": 4.0, "pred_total": 220.0, "spread_confidence": 60, "ou_confidence": 55},
             ), \
             patch.object(
                 aggregate_picks.nba_injury_report,
                 "get_pregame_injuries",
                 return_value={
                     "injury_source": "fallback_unavailable",
                     "home_out_players": [],
                     "away_out_players": [],
                     "home_out_gs": 0.0,
                     "away_out_gs": 0.0,
                     "home_ret_gs": 0.0,
                     "away_ret_gs": 0.0,
                 },
             ):
            aggregate_picks.run()

        self.assertEqual(len(captured_leagues), 2)
        for league in captured_leagues:
            self.assertEqual(league.get("profile"), {"teams": 0, "avg": {}, "rank": {}})
            self.assertEqual(league.get("effects"), {"home_n": 3})
            self.assertEqual(league.get("season"), {"teams": 2})
            self.assertEqual(league.get("sigmas"), {"spread": 12.0})
