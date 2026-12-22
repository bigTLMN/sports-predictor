import json
import os
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from unittest.mock import patch
from zoneinfo import ZoneInfo

import pandas as pd

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ["NBA_SQLITE_PATH"] = os.path.join(tempfile.mkdtemp(), "nba.sqlite")

import sqlite_store
import nba_injury_report as inj

ET = ZoneInfo("America/New_York")
UTC = timezone.utc

CLEARED_LAYOUT = """
                                         Injury Report: 12/21/26 05:00 PM

Game Date    Game Time    Matchup   Team                        Player Name        Current Status   Reason

12/21/2026   07:00 (ET)   BOS@CLE   Boston Celtics              Tatum, Jayson      Questionable     Injury/Illness - Left Ankle

                                    Cleveland Cavaliers         Allen, Jarrett     Out              Injury/Illness - Left Knee
"""


class PriorOutPlayersFlowTests(unittest.TestCase):
    def setUp(self):
        inj.clear_report_cache()
        self.db_path = os.path.join(tempfile.mkdtemp(), "nba.sqlite")
        self.conn = sqlite_store.connect(self.db_path)
        self.cle = sqlite_store.upsert_team(self.conn, "CLE", "Cavaliers", "Cleveland Cavaliers", None, 1610612739)
        self.nyk = sqlite_store.upsert_team(self.conn, "NYK", "Knicks", "New York Knicks", None, 1610612752)
        self.bos = sqlite_store.upsert_team(self.conn, "BOS", "Celtics", "Boston Celtics", None, 1610612738)
        self.prior_match_id = sqlite_store.upsert_match(self.conn, {
            "date": "2026-12-20T00:00:00Z",
            "start_time": "2026-12-20T00:00:00Z",
            "home_team_id": self.cle,
            "away_team_id": self.nyk,
            "status": "STATUS_FINISHED",
            "home_score": 110,
            "away_score": 100,
            "period_scores": None,
            "vegas_spread": -3.5,
            "vegas_total": 220.5,
        })
        sqlite_store.upsert_pick(self.conn, {
            "match_id": self.prior_match_id,
            "recommended_team_id": self.cle,
            "confidence_score": 60,
            "spread_logic": "en",
            "spread_logic_zh": "zh",
            "line_info": "-3.5",
            "ou_pick": "OVER",
            "ou_line": 220.5,
            "ou_confidence": 55,
            "analysis_content": "a",
            "analysis_content_zh": "甲",
            "analysis_facts": {
                "bplus": {
                    "injury_source": "nba_official_pdf",
                    "out_players": {
                        "CLE": ["donovan mitchell", "jarrett allen"],
                        "NYK": ["jalen brunson"],
                    },
                }
            },
            "predicted_margin": 4.0,
            "predicted_total": 225.0,
            "created_at": "2026-12-19T12:00:00",
        })
        self.current_match = {
            "id": 99,
            "date": "2026-12-22T00:00:00Z",
            "start_time": "2026-12-22T00:00:00Z",
            "home_team": {"code": "CLE"},
            "away_team": {"code": "BOS"},
        }

    def _insert_prior_pick(
        self,
        date,
        home_id,
        away_id,
        out_players,
        created_at="2026-12-20T12:00:00",
        injury_source="nba_official_pdf",
    ):
        match_id = sqlite_store.upsert_match(self.conn, {
            "date": date,
            "start_time": date,
            "home_team_id": home_id,
            "away_team_id": away_id,
            "status": "STATUS_FINISHED",
            "home_score": 100,
            "away_score": 99,
            "period_scores": None,
            "vegas_spread": -1.5,
            "vegas_total": 220.5,
        })
        sqlite_store.upsert_pick(self.conn, {
            "match_id": match_id,
            "recommended_team_id": home_id,
            "confidence_score": 55,
            "spread_logic": "en",
            "spread_logic_zh": "zh",
            "line_info": "-1.5",
            "ou_pick": "OVER",
            "ou_line": 220.5,
            "ou_confidence": 50,
            "analysis_content": "a",
            "analysis_content_zh": "甲",
            "analysis_facts": {
                "bplus": {
                    "injury_source": injury_source,
                    "out_players": out_players,
                }
            },
            "predicted_margin": 2.0,
            "predicted_total": 220.0,
            "created_at": created_at,
        })
        return match_id

    def test_prior_out_players_use_utc_order_and_cutoff_not_sql_strings(self):
        """Mixed offsets must be compared in UTC, not as raw ISO strings."""
        import aggregate_picks

        # String DESC would prefer 2026-12-21T02:00:00+00:00 over 2026-12-20T22:00:00-05:00,
        # but the -05:00 stamp is 03:00Z and is the later game.
        self._insert_prior_pick(
            "2026-12-21T02:00:00+00:00",
            self.cle,
            self.nyk,
            {"CLE": ["older utc player"], "NYK": ["nyk older"]},
        )
        self._insert_prior_pick(
            "2026-12-20T22:00:00-05:00",
            self.cle,
            self.bos,
            {"CLE": ["later utc player"], "BOS": ["bos later"]},
        )
        # 2026-12-21T20:00:00-05:00 is 2026-12-22T01:00:00Z, after the cutoff,
        # but the raw string is still less than 2026-12-22T00:00:00+00:00.
        self._insert_prior_pick(
            "2026-12-21T20:00:00-05:00",
            self.cle,
            self.nyk,
            {"CLE": ["after cutoff player"], "NYK": ["nyk after"]},
        )

        prior = aggregate_picks._load_prior_out_players(
            self.conn, "CLE", "BOS", "2026-12-22T00:00:00+00:00"
        )
        self.assertEqual(prior["CLE"], ["later utc player"])
        self.assertEqual(prior["BOS"], ["bos later"])
        self.assertNotEqual(prior["CLE"], ["older utc player"])
        self.assertNotEqual(prior["CLE"], ["after cutoff player"])

    def test_date_only_current_match_pick_is_not_leaked_as_prior(self):
        """Date-only m.date parses as 00:00Z; the current match's later start_time must not treat its own pick as prior."""
        import aggregate_picks

        current_id = sqlite_store.upsert_match(self.conn, {
            "date": "2026-12-22",
            "start_time": "2026-12-22T23:30:00Z",
            "home_team_id": self.cle,
            "away_team_id": self.bos,
            "status": "STATUS_SCHEDULED",
            "home_score": None,
            "away_score": None,
            "period_scores": None,
            "vegas_spread": -6.0,
            "vegas_total": 216.0,
        })
        sqlite_store.upsert_pick(self.conn, {
            "match_id": current_id,
            "recommended_team_id": self.cle,
            "confidence_score": 60,
            "spread_logic": "en",
            "spread_logic_zh": "zh",
            "line_info": "-6.0",
            "ou_pick": "OVER",
            "ou_line": 216.0,
            "ou_confidence": 55,
            "analysis_content": "current",
            "analysis_content_zh": "現",
            "analysis_facts": {
                "bplus": {
                    "injury_source": "nba_official_pdf",
                    "out_players": {
                        "CLE": ["current match leaked player"],
                        "BOS": ["current bos leaked player"],
                    },
                }
            },
            "predicted_margin": 4.0,
            "predicted_total": 216.0,
            "created_at": "2026-12-22T12:00:00",
        })

        prior = aggregate_picks._load_prior_out_players(
            self.conn,
            "CLE",
            "BOS",
            "2026-12-22T23:30:00Z",
            match_id=current_id,
        )
        self.assertEqual(prior["CLE"], ["donovan mitchell", "jarrett allen"])
        self.assertEqual(prior.get("BOS", []), [])
        self.assertNotIn("current match leaked player", prior["CLE"])
        self.assertNotIn("current bos leaked player", prior.get("BOS", []))

    def test_date_only_start_time_same_day_is_not_treated_as_prior(self):
        """A date-only chosen timestamp (start_time or date) on/after the cutoff date must be skipped."""
        import aggregate_picks

        self._insert_prior_pick(
            "2026-12-22",
            self.cle,
            self.bos,
            {"CLE": ["same day date-only player"], "BOS": ["same day bos date-only"]},
        )

        prior = aggregate_picks._load_prior_out_players(
            self.conn,
            "CLE",
            "BOS",
            "2026-12-22T23:30:00Z",
        )
        self.assertEqual(prior["CLE"], ["donovan mitchell", "jarrett allen"])
        self.assertEqual(prior.get("BOS", []), [])
        self.assertNotIn("same day date-only player", prior["CLE"])
        self.assertNotIn("same day bos date-only", prior.get("BOS", []))

    def test_fallback_unavailable_row_does_not_overwrite_official_out_list(self):
        """A newer fallback_unavailable pick with empty outs must not replace an older official PDF out list."""
        import aggregate_picks

        self._insert_prior_pick(
            "2026-12-21T00:00:00Z",
            self.cle,
            self.bos,
            {"CLE": [], "BOS": []},
            injury_source="fallback_unavailable",
        )

        prior = aggregate_picks._load_prior_out_players(
            self.conn, "CLE", "BOS", "2026-12-22T00:00:00Z"
        )
        self.assertEqual(prior["CLE"], ["donovan mitchell", "jarrett allen"])
        self.assertNotEqual(prior["CLE"], [])
        self.assertEqual(prior.get("BOS", []), [])

    def test_loads_prior_out_players_from_earlier_pick_and_counts_returning(self):
        import aggregate_picks

        prior = aggregate_picks._load_prior_out_players(
            self.conn, "CLE", "BOS", "2026-12-22T00:00:00Z"
        )
        self.assertEqual(prior["CLE"], ["donovan mitchell", "jarrett allen"])
        self.assertEqual(prior.get("BOS", []), [])

        tipoff = datetime(2026, 12, 21, 19, 0, tzinfo=ET).astimezone(UTC)
        as_of = datetime(2026, 12, 21, 18, 0, tzinfo=ET).astimezone(UTC)
        stats = {
            "donovan mitchell": {"gs": 18.0, "pts": 24.0},
            "jarrett allen": {"gs": 14.0, "pts": 16.0},
            "jayson tatum": {"gs": 20.0, "pts": 27.0},
        }

        def fetcher(url, timeout=8.0):
            return b"%PDF-1.4 sample"

        with patch.object(inj, "extract_pdf_text", return_value=CLEARED_LAYOUT):
            without_prior = inj.get_pregame_injuries(
                tipoff, "CLE", "BOS", as_of_utc=as_of, player_stats=stats, fetcher=fetcher
            )
            inj.clear_report_cache()
            with_prior = inj.get_pregame_injuries(
                tipoff,
                "CLE",
                "BOS",
                as_of_utc=as_of,
                player_stats=stats,
                fetcher=fetcher,
                prior_out_players=prior,
            )

        self.assertEqual(without_prior["injury_source"], "nba_official_pdf")
        self.assertAlmostEqual(without_prior["home_ret_gs"], 0.0)
        self.assertEqual(with_prior["injury_source"], "nba_official_pdf")
        # Mitchell was Out last game and is absent from today's report, so he counts as returning.
        # Allen is still Out today, so he does not.
        self.assertAlmostEqual(with_prior["home_ret_gs"], 18.0)
        self.assertAlmostEqual(with_prior["home_ret_pts"], 24.0)
        self.assertEqual(with_prior["home_out_players"], ["jarrett allen"])
        self.assertGreater(with_prior["home_ret_gs"], without_prior["home_ret_gs"])

    def test_bplus_injury_features_pass_loaded_prior_out_players(self):
        import aggregate_picks

        captured = {}

        def fake_get_pregame_injuries(*args, **kwargs):
            captured["args"] = args
            captured["kwargs"] = kwargs
            return {
                "injury_source": "nba_official_pdf",
                "home_out_players": ["jarrett allen"],
                "away_out_players": [],
                "home_ret_gs": 18.0,
            }

        match = {
            "start_time": "2026-12-22T00:00:00Z",
            "date": "2026-12-22T00:00:00Z",
        }
        with patch.object(aggregate_picks.nba_injury_report, "get_pregame_injuries", side_effect=fake_get_pregame_injuries):
            feats = aggregate_picks._bplus_injury_features(
                match,
                "CLE",
                "BOS",
                datetime(2026, 12, 21, 18, 0, tzinfo=UTC),
                player_stats={},
                conn=self.conn,
            )
        self.assertEqual(feats["injury_source"], "nba_official_pdf")
        self.assertIn("prior_out_players", captured["kwargs"])
        self.assertEqual(
            captured["kwargs"]["prior_out_players"]["CLE"],
            ["donovan mitchell", "jarrett allen"],
        )

    def test_saved_bplus_facts_include_current_out_players(self):
        import aggregate_picks

        facts = aggregate_picks._attach_bplus_facts(
            {"form": {}},
            {
                "injury_source": "nba_official_pdf",
                "out_players": {"CLE": ["jarrett allen"], "BOS": []},
            },
        )
        self.assertEqual(facts["bplus"]["out_players"]["CLE"], ["jarrett allen"])
        encoded = json.dumps(facts)
        self.assertIn("jarrett allen", encoded)

    def test_consecutive_in_batch_games_propagate_out_players(self):
        """Game 2 of a same-batch back-to-back must see game 1 official outs."""
        import aggregate_picks

        game1_id = sqlite_store.upsert_match(self.conn, {
            "date": "2026-12-22T00:00:00Z",
            "start_time": "2026-12-22T00:00:00Z",
            "home_team_id": self.cle,
            "away_team_id": self.nyk,
            "status": "STATUS_SCHEDULED",
            "home_score": None,
            "away_score": None,
            "period_scores": None,
            "vegas_spread": -4.5,
            "vegas_total": 218.5,
        })
        game2_id = sqlite_store.upsert_match(self.conn, {
            "date": "2026-12-22T19:30:00Z",
            "start_time": "2026-12-22T19:30:00Z",
            "home_team_id": self.cle,
            "away_team_id": self.bos,
            "status": "STATUS_SCHEDULED",
            "home_score": None,
            "away_score": None,
            "period_scores": None,
            "vegas_spread": -6.0,
            "vegas_total": 216.0,
        })

        captured = []

        def fake_injuries(
            tip, home, away, as_of_utc=None, player_stats=None, fetcher=None, prior_out_players=None
        ):
            captured.append({
                "home": home,
                "away": away,
                "prior": dict(prior_out_players or {}),
            })
            if home == "CLE" and away == "NYK":
                home_out, away_out = ["jarrett allen"], []
            else:
                home_out, away_out = [], []
            return {
                "injury_source": "nba_official_pdf",
                "home_out_players": home_out,
                "away_out_players": away_out,
                "home_out_gs": 0.0,
                "away_out_gs": 0.0,
                "home_ret_gs": 0.0,
                "away_ret_gs": 0.0,
            }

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

        with patch.object(aggregate_picks, "datetime", FrozenDateTime), \
             patch.object(aggregate_picks.sqlite_store, "connect", return_value=self.conn), \
             patch.object(aggregate_picks, "get_latest_stats", return_value=stats), \
             patch.object(aggregate_picks, "load_schedule_for_b2b", return_value=pd.DataFrame(columns=["teamId", "gameDateTimeEst"])), \
             patch.object(aggregate_picks, "_load_bplus_runtime", return_value=runtime), \
             patch.object(aggregate_picks.insight_writer, "load_team_logs", return_value=pd.DataFrame()), \
             patch.object(aggregate_picks.insight_writer, "league_context", return_value={}), \
             patch.object(aggregate_picks.insight_writer, "historical_effects", return_value={}), \
             patch.object(aggregate_picks.insight_writer, "season_ranks", return_value={}), \
             patch.object(aggregate_picks.insight_writer, "line_sigmas", return_value={}), \
             patch.object(aggregate_picks.insight_writer, "model_record", return_value={}), \
             patch.object(
                 aggregate_picks.insight_writer,
                 "build_insight",
                 return_value=("en", "zh", {"form": {}}),
             ), \
             patch.object(aggregate_picks.bplus_model, "build_state_before", return_value={}), \
             patch.object(aggregate_picks.bplus_model, "build_pregame_features_from_state", return_value={}), \
             patch.object(
                 aggregate_picks.bplus_model,
                 "predict_bplus",
                 return_value={"pred_margin": 4.0, "pred_total": 220.0, "spread_confidence": 60, "ou_confidence": 55},
             ), \
             patch.object(aggregate_picks.nba_injury_report, "get_pregame_injuries", side_effect=fake_injuries):
            aggregate_picks.run()

        self.assertEqual(len(captured), 2)
        self.assertEqual(captured[0]["home"], "CLE")
        self.assertEqual(captured[0]["away"], "NYK")
        self.assertEqual(captured[0]["prior"]["CLE"], ["donovan mitchell", "jarrett allen"])
        self.assertEqual(captured[1]["home"], "CLE")
        self.assertEqual(captured[1]["away"], "BOS")
        # Game 1 listed only Allen as Out; Mitchell was returning. Game 2 must use that list.
        self.assertEqual(captured[1]["prior"]["CLE"], ["jarrett allen"])
        self.assertNotEqual(game1_id, game2_id)

    def test_in_batch_outs_override_stale_same_tipoff_sqlite_pick(self):
        """If game 1 already has a SQLite pick at the same tipoff, game 2 uses this run's official outs."""
        import aggregate_picks

        game1_tip = "2026-12-22T00:00:00Z"
        game1_id = sqlite_store.upsert_match(self.conn, {
            "date": game1_tip,
            "start_time": game1_tip,
            "home_team_id": self.cle,
            "away_team_id": self.nyk,
            "status": "STATUS_SCHEDULED",
            "home_score": None,
            "away_score": None,
            "period_scores": None,
            "vegas_spread": -4.5,
            "vegas_total": 218.5,
        })
        game2_id = sqlite_store.upsert_match(self.conn, {
            "date": "2026-12-22T19:30:00Z",
            "start_time": "2026-12-22T19:30:00Z",
            "home_team_id": self.cle,
            "away_team_id": self.bos,
            "status": "STATUS_SCHEDULED",
            "home_score": None,
            "away_score": None,
            "period_scores": None,
            "vegas_spread": -6.0,
            "vegas_total": 216.0,
        })
        sqlite_store.upsert_pick(self.conn, {
            "match_id": game1_id,
            "recommended_team_id": self.cle,
            "confidence_score": 60,
            "spread_logic": "en",
            "spread_logic_zh": "zh",
            "line_info": "-4.5",
            "ou_pick": "OVER",
            "ou_line": 218.5,
            "ou_confidence": 55,
            "analysis_content": "stale",
            "analysis_content_zh": "舊",
            "analysis_facts": {
                "bplus": {
                    "injury_source": "nba_official_pdf",
                    "out_players": {
                        "CLE": ["stale mitchell", "jarrett allen"],
                        "NYK": ["jalen brunson"],
                    },
                }
            },
            "predicted_margin": 4.0,
            "predicted_total": 225.0,
            "created_at": "2026-12-21T10:00:00",
        })

        captured = []

        def fake_injuries(
            tip, home, away, as_of_utc=None, player_stats=None, fetcher=None, prior_out_players=None
        ):
            captured.append({
                "home": home,
                "away": away,
                "prior": dict(prior_out_players or {}),
            })
            if home == "CLE" and away == "NYK":
                home_out, away_out = ["jarrett allen"], []
            else:
                home_out, away_out = [], []
            return {
                "injury_source": "nba_official_pdf",
                "home_out_players": home_out,
                "away_out_players": away_out,
                "home_out_gs": 0.0,
                "away_out_gs": 0.0,
                "home_ret_gs": 0.0,
                "away_ret_gs": 0.0,
            }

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

        with patch.object(aggregate_picks, "datetime", FrozenDateTime), \
             patch.object(aggregate_picks.sqlite_store, "connect", return_value=self.conn), \
             patch.object(aggregate_picks, "get_latest_stats", return_value=stats), \
             patch.object(aggregate_picks, "load_schedule_for_b2b", return_value=pd.DataFrame(columns=["teamId", "gameDateTimeEst"])), \
             patch.object(aggregate_picks, "_load_bplus_runtime", return_value=runtime), \
             patch.object(aggregate_picks.insight_writer, "load_team_logs", return_value=pd.DataFrame()), \
             patch.object(aggregate_picks.insight_writer, "league_context", return_value={}), \
             patch.object(aggregate_picks.insight_writer, "historical_effects", return_value={}), \
             patch.object(aggregate_picks.insight_writer, "season_ranks", return_value={}), \
             patch.object(aggregate_picks.insight_writer, "line_sigmas", return_value={}), \
             patch.object(aggregate_picks.insight_writer, "model_record", return_value={}), \
             patch.object(
                 aggregate_picks.insight_writer,
                 "build_insight",
                 return_value=("en", "zh", {"form": {}}),
             ), \
             patch.object(aggregate_picks.bplus_model, "build_state_before", return_value={}), \
             patch.object(aggregate_picks.bplus_model, "build_pregame_features_from_state", return_value={}), \
             patch.object(
                 aggregate_picks.bplus_model,
                 "predict_bplus",
                 return_value={"pred_margin": 4.0, "pred_total": 220.0, "spread_confidence": 60, "ou_confidence": 55},
             ), \
             patch.object(aggregate_picks.nba_injury_report, "get_pregame_injuries", side_effect=fake_injuries):
            aggregate_picks.run()

        self.assertEqual(len(captured), 2)
        self.assertEqual(captured[0]["home"], "CLE")
        self.assertEqual(captured[0]["away"], "NYK")
        self.assertEqual(captured[1]["home"], "CLE")
        self.assertEqual(captured[1]["away"], "BOS")
        # Game 1's freshly fetched official outs must beat the stale same-tipoff SQLite pick.
        self.assertEqual(captured[1]["prior"]["CLE"], ["jarrett allen"])
        self.assertNotEqual(captured[1]["prior"]["CLE"], ["stale mitchell", "jarrett allen"])
        self.assertNotEqual(game1_id, game2_id)

    def test_remember_batch_out_players_skips_date_only_timestamp(self):
        """Date-only chosen timestamps must not enter the in-batch cache."""
        import aggregate_picks

        batch = {}
        feats = {
            "home_out_players": ["jarrett allen"],
            "away_out_players": [],
        }
        aggregate_picks._remember_batch_out_players(
            batch, "CLE", "NYK", "2026-12-22", "nba_official_pdf", feats
        )
        self.assertEqual(batch, {})

        aggregate_picks._remember_batch_out_players(
            batch, "CLE", "NYK", "2026-12-22T00:00:00Z", "nba_official_pdf", feats
        )
        self.assertEqual(batch["CLE"][1], ["jarrett allen"])
        self.assertEqual(batch["NYK"][1], [])

    def test_date_only_in_batch_game_does_not_bypass_same_day_guard(self):
        """A date-only game 1 must not leak same-day outs into game 2 via batch_out_players."""
        import aggregate_picks

        game1_id = sqlite_store.upsert_match(self.conn, {
            "date": "2026-12-22",
            "start_time": "2026-12-22",
            "home_team_id": self.cle,
            "away_team_id": self.nyk,
            "status": "STATUS_SCHEDULED",
            "home_score": None,
            "away_score": None,
            "period_scores": None,
            "vegas_spread": -4.5,
            "vegas_total": 218.5,
        })
        game2_id = sqlite_store.upsert_match(self.conn, {
            "date": "2026-12-22T19:30:00Z",
            "start_time": "2026-12-22T19:30:00Z",
            "home_team_id": self.cle,
            "away_team_id": self.bos,
            "status": "STATUS_SCHEDULED",
            "home_score": None,
            "away_score": None,
            "period_scores": None,
            "vegas_spread": -6.0,
            "vegas_total": 216.0,
        })

        captured = []

        def fake_injuries(
            tip, home, away, as_of_utc=None, player_stats=None, fetcher=None, prior_out_players=None
        ):
            captured.append({
                "home": home,
                "away": away,
                "prior": dict(prior_out_players or {}),
            })
            if home == "CLE" and away == "NYK":
                home_out, away_out = ["jarrett allen"], []
            else:
                home_out, away_out = [], []
            return {
                "injury_source": "nba_official_pdf",
                "home_out_players": home_out,
                "away_out_players": away_out,
                "home_out_gs": 0.0,
                "away_out_gs": 0.0,
                "home_ret_gs": 0.0,
                "away_ret_gs": 0.0,
            }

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

        with patch.object(aggregate_picks, "datetime", FrozenDateTime), \
             patch.object(aggregate_picks.sqlite_store, "connect", return_value=self.conn), \
             patch.object(aggregate_picks, "get_latest_stats", return_value=stats), \
             patch.object(aggregate_picks, "load_schedule_for_b2b", return_value=pd.DataFrame(columns=["teamId", "gameDateTimeEst"])), \
             patch.object(aggregate_picks, "_load_bplus_runtime", return_value=runtime), \
             patch.object(aggregate_picks.insight_writer, "load_team_logs", return_value=pd.DataFrame()), \
             patch.object(aggregate_picks.insight_writer, "league_context", return_value={}), \
             patch.object(aggregate_picks.insight_writer, "historical_effects", return_value={}), \
             patch.object(aggregate_picks.insight_writer, "season_ranks", return_value={}), \
             patch.object(aggregate_picks.insight_writer, "line_sigmas", return_value={}), \
             patch.object(aggregate_picks.insight_writer, "model_record", return_value={}), \
             patch.object(
                 aggregate_picks.insight_writer,
                 "build_insight",
                 return_value=("en", "zh", {"form": {}}),
             ), \
             patch.object(aggregate_picks.bplus_model, "build_state_before", return_value={}), \
             patch.object(aggregate_picks.bplus_model, "build_pregame_features_from_state", return_value={}), \
             patch.object(
                 aggregate_picks.bplus_model,
                 "predict_bplus",
                 return_value={"pred_margin": 4.0, "pred_total": 220.0, "spread_confidence": 60, "ou_confidence": 55},
             ), \
             patch.object(aggregate_picks.nba_injury_report, "get_pregame_injuries", side_effect=fake_injuries):
            aggregate_picks.run()

        self.assertEqual(len(captured), 2)
        self.assertEqual(captured[0]["home"], "CLE")
        self.assertEqual(captured[0]["away"], "NYK")
        self.assertEqual(captured[1]["home"], "CLE")
        self.assertEqual(captured[1]["away"], "BOS")
        # SQLite same-day guard skips the date-only game 1; the batch cache must not restore it.
        self.assertEqual(captured[1]["prior"]["CLE"], ["donovan mitchell", "jarrett allen"])
        self.assertNotEqual(captured[1]["prior"]["CLE"], ["jarrett allen"])
        self.assertNotEqual(game1_id, game2_id)

    def test_rerun_fallback_unavailable_preserves_saved_official_out_players(self):
        """A transient fallback_unavailable rerun must not clobber saved official outs."""
        import aggregate_picks

        match_id = sqlite_store.upsert_match(self.conn, {
            "date": "2026-12-22T00:00:00Z",
            "start_time": "2026-12-22T00:00:00Z",
            "home_team_id": self.cle,
            "away_team_id": self.bos,
            "status": "STATUS_SCHEDULED",
            "home_score": None,
            "away_score": None,
            "period_scores": None,
            "vegas_spread": -6.0,
            "vegas_total": 216.0,
        })
        saved_outs = {
            "CLE": ["jarrett allen"],
            "BOS": ["jayson tatum"],
        }
        sqlite_store.upsert_pick(self.conn, {
            "match_id": match_id,
            "recommended_team_id": self.cle,
            "confidence_score": 60,
            "spread_logic": "en",
            "spread_logic_zh": "zh",
            "line_info": "-6.0",
            "ou_pick": "OVER",
            "ou_line": 216.0,
            "ou_confidence": 55,
            "analysis_content": "saved official",
            "analysis_content_zh": "官方",
            "analysis_facts": {
                "bplus": {
                    "injury_source": "nba_official_pdf",
                    "out_players": saved_outs,
                }
            },
            "predicted_margin": 4.0,
            "predicted_total": 216.0,
            "created_at": "2026-12-21T10:00:00",
        })

        later_id = sqlite_store.upsert_match(self.conn, {
            "date": "2026-12-22T19:30:00Z",
            "start_time": "2026-12-22T19:30:00Z",
            "home_team_id": self.cle,
            "away_team_id": self.nyk,
            "status": "STATUS_SCHEDULED",
            "home_score": None,
            "away_score": None,
            "period_scores": None,
            "vegas_spread": -4.5,
            "vegas_total": 218.5,
        })

        captured = []

        def fake_injuries(
            tip, home, away, as_of_utc=None, player_stats=None, fetcher=None, prior_out_players=None
        ):
            captured.append({
                "home": home,
                "away": away,
                "prior": dict(prior_out_players or {}),
            })
            if home == "CLE" and away == "BOS":
                return {
                    "injury_source": "fallback_unavailable",
                    "home_out_players": [],
                    "away_out_players": [],
                    "home_out_gs": 0.0,
                    "away_out_gs": 0.0,
                    "home_ret_gs": 0.0,
                    "away_ret_gs": 0.0,
                }
            return {
                "injury_source": "nba_official_pdf",
                "home_out_players": [],
                "away_out_players": [],
                "home_out_gs": 0.0,
                "away_out_gs": 0.0,
                "home_ret_gs": 0.0,
                "away_ret_gs": 0.0,
            }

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

        with patch.object(aggregate_picks, "datetime", FrozenDateTime), \
             patch.object(aggregate_picks.sqlite_store, "connect", return_value=self.conn), \
             patch.object(aggregate_picks, "get_latest_stats", return_value=stats), \
             patch.object(aggregate_picks, "load_schedule_for_b2b", return_value=pd.DataFrame(columns=["teamId", "gameDateTimeEst"])), \
             patch.object(aggregate_picks, "_load_bplus_runtime", return_value=runtime), \
             patch.object(aggregate_picks.insight_writer, "load_team_logs", return_value=pd.DataFrame()), \
             patch.object(aggregate_picks.insight_writer, "league_context", return_value={}), \
             patch.object(aggregate_picks.insight_writer, "historical_effects", return_value={}), \
             patch.object(aggregate_picks.insight_writer, "season_ranks", return_value={}), \
             patch.object(aggregate_picks.insight_writer, "line_sigmas", return_value={}), \
             patch.object(aggregate_picks.insight_writer, "model_record", return_value={}), \
             patch.object(
                 aggregate_picks.insight_writer,
                 "build_insight",
                 return_value=("en", "zh", {"form": {}}),
             ), \
             patch.object(aggregate_picks.bplus_model, "build_state_before", return_value={}), \
             patch.object(aggregate_picks.bplus_model, "build_pregame_features_from_state", return_value={}), \
             patch.object(
                 aggregate_picks.bplus_model,
                 "predict_bplus",
                 return_value={"pred_margin": 4.0, "pred_total": 220.0, "spread_confidence": 60, "ou_confidence": 55},
             ), \
             patch.object(aggregate_picks.nba_injury_report, "get_pregame_injuries", side_effect=fake_injuries):
            aggregate_picks.run()

        row = self.conn.execute(
            "SELECT analysis_facts, analysis_content FROM aggregated_picks WHERE match_id=?",
            (match_id,),
        ).fetchone()
        facts = json.loads(row["analysis_facts"]) if isinstance(row["analysis_facts"], str) else row["analysis_facts"]
        bplus = facts["bplus"]
        self.assertEqual(row["analysis_content"], "en")
        self.assertEqual(bplus["injury_source"], "nba_official_pdf")
        self.assertEqual(bplus["out_players"]["CLE"], ["jarrett allen"])
        self.assertEqual(bplus["out_players"]["BOS"], ["jayson tatum"])
        self.assertNotEqual(bplus["injury_source"], "fallback_unavailable")
        self.assertNotEqual(bplus["out_players"]["CLE"], [])
        # Later same-batch game must see the preserved official outs, not empty fallback lists.
        self.assertEqual(len(captured), 2)
        self.assertEqual(captured[1]["home"], "CLE")
        self.assertEqual(captured[1]["away"], "NYK")
        self.assertEqual(captured[1]["prior"]["CLE"], ["jarrett allen"])
        self.assertNotEqual(later_id, match_id)


if __name__ == "__main__":
    unittest.main()
