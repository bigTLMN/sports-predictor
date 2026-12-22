import os
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone

import pandas as pd

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import bplus_model as bp
import sqlite_store

UTC = timezone.utc


def _game(day, home, away, hs, aws, spread=-3.5, total=220.5):
    start = datetime(2026, 11, day, 0, 0, tzinfo=UTC)
    return {
        "game_dt": start,
        "home_code": home,
        "away_code": away,
        "home_score": hs,
        "away_score": aws,
        "vegas_spread": spread,
        "vegas_total": total,
    }


class FeatureLeakageTests(unittest.TestCase):
    def test_mutating_current_or_future_scores_does_not_change_pregame_features(self):
        games = [
            _game(1, "BOS", "NYK", 110, 100, -4.5, 218.5),
            _game(2, "NYK", "BOS", 99, 105, 2.5, 221.0),
            _game(3, "BOS", "NYK", 120, 90, -6.0, 224.0),
        ]
        state = bp.TeamHistoryState()
        feats_before = []
        for g in games:
            feats_before.append(
                bp.build_pregame_features_from_state(
                    state, g["home_code"], g["away_code"], g["game_dt"],
                    g["vegas_spread"], g["vegas_total"], {},
                )
            )
            state.update_with_result(g["home_code"], g["away_code"], g["game_dt"], g["home_score"], g["away_score"])

        mutated = [dict(g) for g in games]
        mutated[1]["home_score"] = 150
        mutated[1]["away_score"] = 80
        mutated[2]["home_score"] = 70
        mutated[2]["away_score"] = 140
        state2 = bp.TeamHistoryState()
        feats_after = []
        for i, g in enumerate(mutated):
            feats_after.append(
                bp.build_pregame_features_from_state(
                    state2, g["home_code"], g["away_code"], g["game_dt"],
                    g["vegas_spread"], g["vegas_total"], {},
                )
            )
            # Features for game i must be computed before applying game i's result.
            if i == 0:
                self.assertEqual(feats_before[0], feats_after[0])
            state2.update_with_result(g["home_code"], g["away_code"], g["game_dt"], g["home_score"], g["away_score"])

        self.assertEqual(feats_before[1]["elo_m"], feats_after[1]["elo_m"])
        self.assertEqual(feats_before[1]["diff_m10"], feats_after[1]["diff_m10"])
        # Game 3 features may change because game 2 result changed, which is allowed
        # only after game 2. Game 2 features themselves must stay identical.
        self.assertEqual(feats_before[1], feats_after[1])


class EloL10B2BTests(unittest.TestCase):
    def test_elo_updates_with_home_advantage_and_margin_weight(self):
        state = bp.TeamHistoryState()
        dt = datetime(2026, 11, 1, tzinfo=UTC)
        feats = bp.build_pregame_features_from_state(state, "BOS", "NYK", dt, -3.5, 220.5, {})
        self.assertAlmostEqual(feats["elo_m"], 65.0 / 28.0)
        self.assertAlmostEqual(feats["sum_t10"], 228.0)
        state.update_with_result("BOS", "NYK", dt, 110, 100)
        self.assertGreater(state.elo["BOS"], 1500.0)
        self.assertLess(state.elo["NYK"], 1500.0)

    def test_last_ten_margin_and_total_and_b2b(self):
        state = bp.TeamHistoryState()
        day1 = datetime(2026, 11, 1, tzinfo=UTC)
        day2 = datetime(2026, 11, 2, tzinfo=UTC)
        state.update_with_result("BOS", "NYK", day1, 110, 100)
        feats = bp.build_pregame_features_from_state(state, "BOS", "MIA", day2, -1.5, 215.0, {})
        self.assertAlmostEqual(feats["diff_m10"], 10.0)
        # BOS last-10 total is 210; MIA has no games so defaults to 228.
        self.assertAlmostEqual(feats["sum_t10"], 0.5 * (210.0 + 228.0))
        self.assertEqual(feats["diff_b2b"], 1.0)
        self.assertEqual(feats["sum_b2b"], 1.0)
        later = datetime(2026, 11, 5, tzinfo=UTC)
        feats_rested = bp.build_pregame_features_from_state(state, "BOS", "MIA", later, -1.5, 215.0, {})
        self.assertEqual(feats_rested["diff_b2b"], 0.0)

    def test_elo_m_uses_r31b_scale_after_uneven_results(self):
        state = bp.TeamHistoryState()
        day1 = datetime(2026, 11, 1, 23, 0, tzinfo=UTC)
        day2 = datetime(2026, 11, 3, 23, 0, tzinfo=UTC)
        state.update_with_result("BOS", "NYK", day1, 120, 100)
        feats = bp.build_pregame_features_from_state(state, "BOS", "NYK", day2, -3.5, 220.5, {})
        expected = (state.elo["BOS"] - state.elo["NYK"] + 65.0) / 28.0
        self.assertAlmostEqual(feats["elo_m"], expected)
        self.assertNotAlmostEqual(feats["elo_m"], (state.elo["BOS"] + 65.0) - state.elo["NYK"])

    def test_season_boundary_regresses_elo_toward_1500(self):
        state = bp.TeamHistoryState()
        april = datetime(2026, 4, 12, 23, 0, tzinfo=UTC)
        october = datetime(2026, 10, 22, 23, 0, tzinfo=UTC)
        state.update_with_result("BOS", "NYK", april, 130, 100)
        bos_before = state.elo["BOS"]
        nyk_before = state.elo["NYK"]
        self.assertGreater(bos_before, 1500.0)
        feats = bp.build_pregame_features_from_state(state, "BOS", "NYK", october, -3.5, 220.5, {})
        bos_regressed = 0.75 * bos_before + 375.0
        nyk_regressed = 0.75 * nyk_before + 375.0
        self.assertAlmostEqual(state.elo["BOS"], bos_regressed)
        self.assertAlmostEqual(state.elo["NYK"], nyk_regressed)
        self.assertAlmostEqual(feats["elo_m"], (bos_regressed - nyk_regressed + 65.0) / 28.0)
        # Same-season snapshot must not regress again.
        later_same_season = datetime(2026, 11, 2, 23, 0, tzinfo=UTC)
        bp.build_pregame_features_from_state(state, "BOS", "MIA", later_same_season, -1.5, 215.0, {})
        self.assertAlmostEqual(state.elo["BOS"], bos_regressed)


class TrainPredictSaveTests(unittest.TestCase):
    def _training_frame(self, n=80):
        rows = []
        start = datetime(2026, 1, 1, tzinfo=UTC)
        for i in range(n):
            margin = 6.0 if i % 2 == 0 else -4.0
            total = 230.0 if i % 3 else 210.0
            spread = -3.5
            vegas_total = 220.5
            rows.append({
                "elo_m": 40.0 if margin > 0 else -20.0,
                "diff_m10": margin / 2,
                "diff_b2b": 0.0,
                "diff_out_gs": 0.0,
                "diff_q_gs": 0.0,
                "diff_ret_gs": 0.0,
                "vegas_spread": spread,
                "sum_t10": 220.0,
                "sum_b2b": 0.0,
                "sum_out_pts": 0.0,
                "sum_q_pts": 0.0,
                "sum_ret_pts": 0.0,
                "vegas_total": vegas_total,
                "actual_margin": margin,
                "actual_total": total,
                "game_dt": start + timedelta(days=i),
            })
        return pd.DataFrame(rows)

    def test_train_save_load_roundtrip_and_predict_thresholds(self):
        artifact = bp.train_bplus_from_dataframe(self._training_frame())
        self.assertEqual(artifact["model_version"], "bplus_r31b_v1")
        self.assertIsNotNone(artifact["spread_model"])
        self.assertIsNotNone(artifact["total_model"])
        self.assertGreaterEqual(artifact["train_rows_sp"], 40)
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "model_bplus.pkl")
            bp.save_bplus(artifact, path)
            loaded = bp.load_bplus(path)
            self.assertIsNotNone(loaded)
            self.assertEqual(loaded["model_version"], "bplus_r31b_v1")
            features = {
                "elo_m": 40.0, "diff_m10": 3.0, "diff_b2b": 0.0,
                "diff_out_gs": 0.0, "diff_q_gs": 0.0, "diff_ret_gs": 0.0,
                "vegas_spread": -3.5,
                "sum_t10": 220.0, "sum_b2b": 0.0, "sum_out_pts": 0.0,
                "sum_q_pts": 0.0, "sum_ret_pts": 0.0, "vegas_total": 220.5,
                "injury_source": "fallback_unavailable",
            }
            pred = bp.predict_bplus(loaded, features)
            self.assertEqual(pred["model_version"], "bplus_r31b_v1")
            self.assertIsNotNone(pred["spread_residual"])
            self.assertAlmostEqual(pred["pred_margin"], -features["vegas_spread"] + pred["spread_residual"])
            self.assertEqual(pred["spread_qualified"], abs(pred["spread_residual"]) >= bp.SPREAD_THRESHOLD)
            self.assertGreaterEqual(pred["spread_confidence"], 50)
            self.assertLessEqual(pred["spread_confidence"], 95)
            self.assertIsNotNone(pred["ou_prob_over"])
            self.assertAlmostEqual(
                pred["pred_total"],
                features["vegas_total"] + (pred["ou_prob_over"] - 0.5) * 14.0,
            )
            self.assertEqual(pred["ou_qualified"], max(pred["ou_prob_over"], 1 - pred["ou_prob_over"]) >= bp.OU_THRESHOLD)
            self.assertGreaterEqual(pred["ou_confidence"], 50)
            self.assertLessEqual(pred["ou_confidence"], 95)

    def test_load_missing_or_corrupt_returns_none(self):
        self.assertIsNone(bp.load_bplus("/no/such/model_bplus.pkl"))
        with tempfile.NamedTemporaryFile(suffix=".pkl", delete=False) as tmp:
            tmp.write(b"not a pickle")
            path = tmp.name
        try:
            self.assertIsNone(bp.load_bplus(path))
        finally:
            os.unlink(path)

    def test_insufficient_rows_or_single_class_sets_model_none(self):
        tiny = bp.train_bplus_from_dataframe(self._training_frame(5))
        self.assertIsNone(tiny["spread_model"])
        self.assertIsNone(tiny["total_model"])
        one_class = self._training_frame(40)
        one_class["actual_total"] = 230.0
        artifact = bp.train_bplus_from_dataframe(one_class)
        self.assertIsNone(artifact["total_model"])

    def test_predict_falls_back_when_models_or_lines_missing(self):
        empty = {
            "model_version": bp.MODEL_VERSION,
            "spread_model": None,
            "total_model": None,
            "features_sp": bp.F_INJ_SP,
            "features_ou": bp.F_INJ_OU,
            "spread_threshold": bp.SPREAD_THRESHOLD,
            "ou_threshold": bp.OU_THRESHOLD,
        }
        pred = bp.predict_bplus(empty, {"vegas_spread": -3.5, "vegas_total": 220.5, "injury_source": "fallback_unavailable"})
        self.assertIsNone(pred["spread_residual"])
        self.assertFalse(pred["spread_qualified"])
        self.assertIsNone(pred["ou_prob_over"])
        self.assertFalse(pred["ou_qualified"])
        artifact = bp.train_bplus_from_dataframe(self._training_frame())
        pred2 = bp.predict_bplus(artifact, {"injury_source": "fallback_unavailable"})
        self.assertIsNone(pred2["pred_margin"])
        self.assertIsNone(pred2["pred_total"])


class HistoryLoadTests(unittest.TestCase):
    def test_load_history_from_sqlite_without_csv_or_kaggle(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = os.path.join(tmp, "nba.sqlite")
            conn = sqlite_store.connect(db)
            home = sqlite_store.upsert_team(conn, "BOS", "Celtics", "Boston Celtics", "h", 1)
            away = sqlite_store.upsert_team(conn, "NYK", "Knicks", "New York Knicks", "a", 2)
            sqlite_store.upsert_match(conn, {
                "date": "2026-11-01", "start_time": "2026-11-01T23:00:00Z",
                "home_team_id": home, "away_team_id": away, "status": "STATUS_FINAL",
                "home_score": 110, "away_score": 100, "vegas_spread": -4.5, "vegas_total": 218.5,
            })
            try:
                history, train_df = bp.load_history_from_sqlite_and_csv(
                    conn, team_stats_csv=os.path.join(tmp, "missing.csv")
                )
                self.assertFalse(history.empty)
                self.assertFalse(train_df.empty)
                self.assertIn("vegas_spread", train_df.columns)
            finally:
                conn.close()


class InferenceCutoffTests(unittest.TestCase):
    def test_completed_game_at_or_after_target_match_time_is_never_included(self):
        cutoff = datetime(2026, 11, 2, 19, 0, tzinfo=UTC)
        history = pd.DataFrame([
            {
                "game_dt": datetime(2026, 11, 1, 19, 0, tzinfo=UTC),
                "home_code": "BOS",
                "away_code": "NYK",
                "home_score": 110.0,
                "away_score": 100.0,
            },
            {
                "game_dt": cutoff,
                "home_code": "BOS",
                "away_code": "MIA",
                "home_score": 140.0,
                "away_score": 90.0,
            },
            {
                "game_dt": datetime(2026, 11, 2, 22, 0, tzinfo=UTC),
                "home_code": "NYK",
                "away_code": "MIA",
                "home_score": 80.0,
                "away_score": 130.0,
            },
        ])
        leaked = bp.replay_state_from_history(history)
        state = bp.build_state_before(history, cutoff)
        target_dt = cutoff
        clean = bp.build_pregame_features_from_state(
            state, "BOS", "NYK", target_dt, -3.5, 220.5, {}
        )
        leaked_feats = bp.build_pregame_features_from_state(
            leaked, "BOS", "NYK", target_dt, -3.5, 220.5, {}
        )
        # Only the Nov 1 BOS win by 10 may enter the inference snapshot.
        # Both BOS and NYK played that game (total 210), so L10 average is 210.
        self.assertAlmostEqual(clean["diff_m10"], 20.0)
        self.assertAlmostEqual(clean["sum_t10"], 210.0)
        self.assertNotAlmostEqual(clean["elo_m"], leaked_feats["elo_m"])
        self.assertNotAlmostEqual(clean["diff_m10"], leaked_feats["diff_m10"])
        self.assertEqual(state.last_date.get("BOS"), datetime(2026, 11, 1, 19, 0, tzinfo=UTC).date())
        self.assertNotIn("MIA", state.last_date)


class PregameTrainingCsvTests(unittest.TestCase):
    def _write_csv(self, path, n=40, injury_scale=1.0):
        rows = []
        for i in range(n):
            sign = 1.0 if i % 2 == 0 else -1.0
            rows.append({
                "date": f"2024-11-{(i % 27) + 1:02d}",
                "season": "2024-25",
                "team_H": "BOS",
                "team_A": "NYK",
                "elo_m": 40.0 * sign,
                "diff_m10": 4.0 * sign,
                "sum_t10": 220.0,
                "diff_b2b": 0.0,
                "sum_b2b": 0.0,
                "diff_out_gs": 6.0 * sign * injury_scale,
                "diff_q_gs": 2.0 * sign * injury_scale,
                "diff_ret_gs": 1.0 * sign * injury_scale,
                "sum_out_pts": 18.0 + (i % 5) * injury_scale,
                "sum_q_pts": 8.0 + (i % 3) * injury_scale,
                "sum_ret_pts": 3.0 + (i % 2) * injury_scale,
                "sp_close": -3.5,
                "ou_close": 220.5,
                "actual_margin": 8.0 * sign,
                "actual_total": 230.0 if i % 3 else 210.0,
            })
        pd.DataFrame(rows).to_csv(path, index=False)

    def test_load_maps_close_lines_and_keeps_nonzero_injury_features(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "bplus_pregame_training.csv")
            self._write_csv(path)
            df = bp.load_pregame_training_csv(path)
            self.assertFalse(df.empty)
            self.assertIn("vegas_spread", df.columns)
            self.assertIn("vegas_total", df.columns)
            self.assertAlmostEqual(float(df["vegas_spread"].iloc[0]), -3.5)
            self.assertAlmostEqual(float(df["vegas_total"].iloc[0]), 220.5)
            self.assertTrue((df["diff_out_gs"].abs() > 0).any())
            self.assertTrue((df["sum_out_pts"].abs() > 0).any())

    def test_train_from_csv_yields_nonzero_injury_coefficients(self):
        with tempfile.TemporaryDirectory() as tmp:
            csv_path = os.path.join(tmp, "bplus_pregame_training.csv")
            model_path = os.path.join(tmp, "model_bplus.pkl")
            self._write_csv(csv_path, n=60)
            artifact = bp.train_and_save_bplus(
                conn=None,
                team_stats_csv=os.path.join(tmp, "missing.csv"),
                path=model_path,
                pregame_csv=csv_path,
                history=pd.DataFrame(),
            )
            self.assertIsNotNone(artifact["spread_model"])
            self.assertIsNotNone(artifact["total_model"])
            coefs = bp.injury_feature_coefficients(artifact)
            for name in ("diff_out_gs", "diff_q_gs", "diff_ret_gs"):
                self.assertNotEqual(coefs["spread"][name], 0.0)
            for name in ("sum_out_pts", "sum_q_pts", "sum_ret_pts"):
                self.assertNotEqual(coefs["total"][name], 0.0)

    def test_csv_absent_trains_from_history_and_injury_provider(self):
        history = pd.DataFrame([
            _game(1, "BOS", "NYK", 110, 100),
            _game(2, "NYK", "BOS", 99, 108),
            _game(3, "BOS", "MIA", 105, 101),
        ] + [
            _game(day, "BOS" if day % 2 else "NYK", "MIA" if day % 2 else "BOS",
                  100 + day, 98, spread=-2.5, total=218.0 + (day % 4))
            for day in range(4, 28)
        ])

        def injury_provider(game):
            home = game["home_code"]
            bump = 5.0 if home == "BOS" else -3.0
            return {
                "diff_out_gs": bump,
                "diff_q_gs": bump / 2.0,
                "diff_ret_gs": 1.0,
                "sum_out_pts": 12.0 + abs(bump),
                "sum_q_pts": 6.0,
                "sum_ret_pts": 2.0,
                "injury_source": "nba_official_pdf",
            }

        df = bp.build_training_dataset(
            history=history,
            pregame_csv=os.path.join(tempfile.gettempdir(), "no-such-bplus-pregame.csv"),
            injury_provider=injury_provider,
        )
        self.assertFalse(df.empty)
        self.assertTrue((df["diff_out_gs"].abs() > 0).any())
        self.assertTrue((df["sum_out_pts"].abs() > 0).any())
        artifact = bp.train_bplus_from_dataframe(df)
        self.assertIsNotNone(artifact["spread_model"])

    def test_csv_primary_appends_later_sqlite_rows_only_with_real_injuries(self):
        with tempfile.TemporaryDirectory() as tmp:
            csv_path = os.path.join(tmp, "bplus_pregame_training.csv")
            self._write_csv(csv_path, n=24)
            later = datetime(2026, 11, 5, 0, 0, tzinfo=UTC)
            history = pd.DataFrame([
                {
                    "game_dt": later,
                    "game_date": "2026-11-05",
                    "home_code": "BOS",
                    "away_code": "NYK",
                    "home_score": 111.0,
                    "away_score": 104.0,
                    "vegas_spread": -4.0,
                    "vegas_total": 219.5,
                },
                {
                    "game_dt": later + timedelta(days=1),
                    "game_date": "2026-11-06",
                    "home_code": "NYK",
                    "away_code": "BOS",
                    "home_score": 99.0,
                    "away_score": 108.0,
                    "vegas_spread": 3.0,
                    "vegas_total": 221.0,
                },
            ])

            def injury_provider(game):
                if str(game.get("game_date")) == "2026-11-05":
                    return {
                        "diff_out_gs": 4.0,
                        "diff_q_gs": 1.0,
                        "diff_ret_gs": 0.5,
                        "sum_out_pts": 14.0,
                        "sum_q_pts": 5.0,
                        "sum_ret_pts": 2.0,
                        "injury_source": "nba_official_pdf",
                    }
                return {"injury_source": "fallback_unavailable"}

            df = bp.build_training_dataset(
                history=history,
                pregame_csv=csv_path,
                injury_provider=injury_provider,
            )
            self.assertGreaterEqual(len(df), 25)
            appended = df[df["vegas_spread"] == -4.0]
            self.assertEqual(len(appended), 1)
            self.assertAlmostEqual(float(appended.iloc[0]["diff_out_gs"]), 4.0)
            self.assertFalse(((df["vegas_spread"] == 3.0) & (df["vegas_total"] == 221.0)).any())


class ImportIntegrationTests(unittest.TestCase):
    def test_train_model_and_aggregate_picks_import_cleanly(self):
        import train_model  # noqa: F401
        import aggregate_picks  # noqa: F401
        self.assertTrue(hasattr(bp, "train_and_save_bplus"))
        self.assertTrue(hasattr(train_model, "train"))


if __name__ == "__main__":
    unittest.main()
