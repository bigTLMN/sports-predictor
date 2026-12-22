import importlib.util
import os
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

SPEC = importlib.util.spec_from_file_location(
    "compare_pipeline_fix", ROOT / "scripts" / "compare_pipeline_fix.py"
)
compare = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(compare)


def _pick(**overrides):
    pick = {
        "match_id": 1,
        "recommended_team_id": 10,
        "line_info": "-3.5",
        "ou_pick": "OVER",
        "ou_line": 220.5,
        "predicted_margin": 4.0,
        "predicted_total": 230.0,
        "analysis_facts": {"projection": {"total_is_default": False}},
        "matches": {
            "date": "2026-11-01",
            "home_team_id": 10,
            "away_team_id": 20,
            "home_score": 110,
            "away_score": 100,
            "vegas_spread": -4.5,
            "vegas_total": 221.5,
            "status": "STATUS_FINISHED",
        },
    }
    pick.update(overrides)
    if "matches" in overrides:
        merged = {
            "date": "2026-11-01",
            "home_team_id": 10,
            "away_team_id": 20,
            "home_score": 110,
            "away_score": 100,
            "vegas_spread": -4.5,
            "vegas_total": 221.5,
            "status": "STATUS_FINISHED",
        }
        merged.update(overrides["matches"])
        pick["matches"] = merged
    return pick


class HistoricalMissingLineTests(unittest.TestCase):
    def test_real_pickem_is_not_treated_as_missing_even_if_later_line_moved(self):
        pick = _pick(
            line_info="0.0",
            analysis_facts={"probability": {"win_market": 0.5}},
            matches={"vegas_spread": -5.5},
        )
        self.assertFalse(compare.historical_spread_missing(pick))

    def test_placeholder_zero_with_null_win_market_is_missing(self):
        pick = _pick(
            line_info="0.0",
            analysis_facts={"probability": {"win_market": None}},
            matches={"vegas_spread": -5.5},
        )
        self.assertTrue(compare.historical_spread_missing(pick))

    def test_placeholder_zero_with_null_win_market_is_missing_even_if_later_spread_is_zero(self):
        pick = _pick(
            line_info="0.0",
            analysis_facts={"probability": {"win_market": None}},
            matches={"vegas_spread": 0.0},
        )
        self.assertTrue(compare.historical_spread_missing(pick))

    def test_legacy_zero_without_facts_is_not_auto_missing(self):
        pick = _pick(line_info="0.0", analysis_facts=None, matches={"vegas_spread": -5.5})
        self.assertFalse(compare.historical_spread_missing(pick))


class AfterAndProxyEstimateTests(unittest.TestCase):
    def test_after_excludes_placeholder_spread_and_default_total(self):
        pick = _pick(
            line_info="0.0",
            ou_line=225.0,
            ou_pick="UNDER",
            analysis_facts={
                "projection": {"total_is_default": True},
                "probability": {"win_market": None},
            },
            matches={"vegas_spread": 1.5, "vegas_total": 227.5, "home_score": 114, "away_score": 121},
        )
        spread, total, flags = compare.after_outcomes(pick)
        self.assertIsNone(spread)
        self.assertIsNone(total)
        self.assertTrue(flags["spread_no_line"])
        self.assertTrue(flags["total_no_line"])

    def test_proxy_estimate_repicks_missing_spread_from_saved_margin(self):
        # Rec-perspective +4.0 with home recommended => home margin +4.0 vs proxy +1.5.
        pick = _pick(
            recommended_team_id=10,
            line_info="0.0",
            predicted_margin=4.0,
            predicted_total=230.0,
            ou_line=225.0,
            ou_pick="UNDER",
            analysis_facts={
                "projection": {"total_is_default": True},
                "probability": {"win_market": None},
            },
            matches={
                "home_team_id": 10,
                "away_team_id": 20,
                "vegas_spread": 1.5,
                "vegas_total": 227.5,
                "home_score": 110,
                "away_score": 100,
            },
        )
        spread, total, flags = compare.proxy_outcomes(pick)
        self.assertEqual(spread, "WIN")
        # predicted_total 230 > proxy 227.5 => OVER; actual 210 => LOSS
        self.assertEqual(total, "LOSS")
        self.assertFalse(flags["spread_no_line"])
        self.assertFalse(flags["total_no_line"])

    def test_proxy_estimate_keeps_policy_b_unpublished(self):
        pick = _pick(
            line_info="",
            recommended_team_id=20,
            matches={"vegas_spread": -14.5, "home_score": 130, "away_score": 110},
        )
        spread, total, flags = compare.proxy_outcomes(pick)
        self.assertIsNone(spread)
        self.assertTrue(flags["spread_policy_b"])
        self.assertEqual(total, "WIN")

    def test_missing_facts_225_is_historical_default_total(self):
        pick = _pick(ou_line=225.0, analysis_facts=None)
        self.assertTrue(compare._historical_default_total(pick))
        _, total, flags = compare.after_outcomes(pick)
        self.assertIsNone(total)
        self.assertTrue(flags["total_no_line"])

    def test_facts_without_total_is_default_225_is_historical_default_total(self):
        pick = _pick(ou_line=225.0, analysis_facts={"projection": {"total_line": 225.0}})
        self.assertTrue(compare._historical_default_total(pick))
        _, total, flags = compare.after_outcomes(pick)
        self.assertIsNone(total)
        self.assertTrue(flags["total_no_line"])

    def test_explicit_false_total_is_default_settles_real_225(self):
        pick = _pick(
            ou_line=225.0,
            ou_pick="OVER",
            analysis_facts={"projection": {"total_is_default": False, "total_line": 225.0}},
            matches={"home_score": 110, "away_score": 120},
        )
        self.assertFalse(compare._historical_default_total(pick))
        _, total, flags = compare.after_outcomes(pick)
        self.assertEqual(total, "WIN")
        self.assertFalse(flags["total_no_line"])

    def test_missing_facts_226_5_is_not_historical_default_total(self):
        pick = _pick(ou_line=226.5, analysis_facts=None)
        self.assertFalse(compare._historical_default_total(pick))
        _, total, flags = compare.after_outcomes(pick)
        self.assertEqual(total, "LOSS")
        self.assertFalse(flags["total_no_line"])


if __name__ == "__main__":
    unittest.main()
