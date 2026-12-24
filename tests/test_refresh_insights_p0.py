import importlib.util
import os
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

import sqlite_store  # noqa: E402

_SPEC = importlib.util.spec_from_file_location(
    "refresh_insights_p0",
    os.path.join(ROOT, "scripts", "refresh_insights_p0.py"),
)
refresh_mod = importlib.util.module_from_spec(_SPEC)
assert _SPEC.loader is not None
_SPEC.loader.exec_module(refresh_mod)


def _facts(**over):
    facts = {
        "rows": [],
        "profile_through": None,
        "profile_games": 0,
        "league_teams": 0,
        "probability": {"win_market": 0.37, "win_model": 0.37},
        "projection": {
            "model_margin": -4.4,
            "market_margin": -4.5,
            "edge": 0.1,
            "market_line": 4.5,
            "model_line": 4.4,
        },
    }
    facts.update(over)
    return facts


class RefreshInsightsP0Tests(unittest.TestCase):
    def setUp(self):
        self.db_path = os.path.join(tempfile.mkdtemp(), "nba.sqlite")
        self.conn = sqlite_store.connect(self.db_path)
        self.home = sqlite_store.upsert_team(
            self.conn, "NY", "Knicks", "New York Knicks", None, 1610612752
        )
        self.away = sqlite_store.upsert_team(
            self.conn, "SA", "Spurs", "San Antonio Spurs", None, 1610612759
        )

    def _match(self, vegas_spread, vegas_total=214.5):
        return sqlite_store.upsert_match(
            self.conn,
            {
                "date": "2026-12-25",
                "start_time": "2026-12-25T00:30:00Z",
                "home_team_id": self.home,
                "away_team_id": self.away,
                "status": "STATUS_SCHEDULED",
                "home_score": 0,
                "away_score": 0,
                "period_scores": None,
                "vegas_spread": vegas_spread,
                "vegas_total": vegas_total,
            },
        )

    def _pick(self, match_id, **over):
        row = {
            "match_id": match_id,
            "recommended_team_id": self.home,
            "confidence_score": 50,
            "spread_logic": "en",
            "spread_logic_zh": "zh",
            "line_info": "4.5",
            "ou_pick": "UNDER",
            "ou_line": 214.5,
            "ou_confidence": 51,
            "analysis_content": "## The Call\nold\n",
            "analysis_content_zh": "## 結論\n舊稿\n",
            "analysis_facts": _facts(),
            "predicted_margin": -4.4,
            "predicted_total": 210.0,
            "created_at": "2026-12-24T00:00:00",
        }
        row.update(over)
        sqlite_store.upsert_pick(self.conn, row)
        return match_id

    def _refreshed(self, match_id):
        refresh_mod.refresh(self.db_path)
        pick = self.conn.execute(
            "SELECT * FROM aggregated_picks WHERE match_id=?", (match_id,)
        ).fetchone()
        return dict(pick)

    def test_refresh_keeps_saved_line_info_when_vegas_spread_moved(self):
        match_id = self._match(vegas_spread=-8.5)
        self._pick(match_id, line_info="4.5")
        pick = self._refreshed(match_id)
        self.assertEqual(pick["line_info"], "4.5")
        self.assertEqual(pick["recommended_team_id"], self.home)
        zh = pick["analysis_content_zh"]
        en = pick["analysis_content"]
        self.assertIn("+4.5", zh)
        self.assertIn("+4.5", en)
        self.assertNotIn("-8.5", zh)
        self.assertNotIn("-8.5", en)
        self.assertNotIn("沒有讓分盤口", zh)

    def test_refresh_does_not_publish_spread_when_original_recommendation_missing(self):
        match_id = self._match(vegas_spread=4.5)
        self._pick(
            match_id,
            recommended_team_id=None,
            confidence_score=None,
            line_info="",
            predicted_margin=-4.4,
            analysis_facts=_facts(
                probability={"win_market": None, "win_model": 0.37},
                projection={
                    "model_margin": -4.4,
                    "market_margin": 0.0,
                    "edge": -4.4,
                    "market_line": None,
                    "model_line": 4.4,
                },
            ),
        )
        pick = self._refreshed(match_id)
        self.assertIsNone(pick["recommended_team_id"])
        self.assertEqual(pick["line_info"], "")
        zh = pick["analysis_content_zh"]
        en = pick["analysis_content"]
        self.assertIn("沒有讓分盤口", zh)
        self.assertIn("No spread was posted", en)
        self.assertNotIn("本場站", zh)
        self.assertNotIn("市場開", zh)
        self.assertNotIn("The market has", en)

    def test_refresh_preserves_withhold_spread_and_saved_facts_line(self):
        match_id = self._match(vegas_spread=-15.5)
        self._pick(
            match_id,
            recommended_team_id=self.away,
            line_info="",
            predicted_margin=13.0,
            analysis_facts=_facts(
                projection={
                    "model_margin": 13.0,
                    "market_margin": 12.5,
                    "edge": 0.5,
                    "market_line": -12.5,
                    "model_line": -13.0,
                }
            ),
        )
        pick = self._refreshed(match_id)
        self.assertEqual(pick["recommended_team_id"], self.away)
        self.assertEqual(pick["line_info"], "")
        zh = pick["analysis_content_zh"]
        en = pick["analysis_content"]
        self.assertIn("大受讓規則", zh)
        self.assertIn("large-underdog rule", en)
        self.assertIn("-12.5", zh)
        self.assertNotIn("-15.5", zh)
        self.assertNotIn("本場站", zh)

    def test_refresh_preserves_historical_missing_spread_placeholder(self):
        match_id = self._match(vegas_spread=-3.5)
        self._pick(
            match_id,
            recommended_team_id=self.home,
            line_info="0.0",
            predicted_margin=2.0,
            analysis_facts=_facts(
                probability={"win_market": None, "win_model": 0.55},
                projection={
                    "model_margin": 2.0,
                    "market_margin": 0.0,
                    "edge": 2.0,
                    "market_line": None,
                    "model_line": -2.0,
                },
            ),
        )
        pick = self._refreshed(match_id)
        self.assertEqual(pick["line_info"], "0.0")
        zh = pick["analysis_content_zh"]
        en = pick["analysis_content"]
        self.assertIn("沒有讓分盤口", zh)
        self.assertIn("No spread was posted", en)
        self.assertNotIn("-3.5", zh)
        self.assertNotIn("市場開", zh)
        self.assertNotIn("本場站", zh)

    def test_refresh_recovers_withhold_spread_from_market_margin_without_line_info(self):
        match_id = self._match(vegas_spread=-15.5)
        self._pick(
            match_id,
            recommended_team_id=self.away,
            line_info="",
            predicted_margin=13.0,
            analysis_content=(
                "## The Call\nThe spread model leans SA on the road, but the line is +12.5 "
                "and our large-underdog rule keeps a pick of that size off the board.\n"
            ),
            analysis_content_zh=(
                "## 結論\n讓分模型偏向客場的 SA，但盤口是 +12.5，"
                "依大受讓規則這種級距不發佈讓分建議。\n"
            ),
            analysis_facts=_facts(
                projection={
                    "model_margin": 13.0,
                    "market_margin": -12.5,
                    "edge": 25.5,
                }
            ),
        )
        pick = self._refreshed(match_id)
        self.assertEqual(pick["recommended_team_id"], self.away)
        self.assertEqual(pick["line_info"], "")
        zh = pick["analysis_content_zh"]
        en = pick["analysis_content"]
        self.assertIn("大受讓規則", zh)
        self.assertIn("large-underdog rule", en)
        self.assertIn("+12.5", zh)
        self.assertIn("+12.5", en)
        self.assertNotIn("-15.5", zh)
        self.assertNotIn("-15.5", en)
        self.assertNotIn("沒有讓分盤口", zh)
        self.assertNotIn("No spread was posted", en)
        facts = pick["analysis_facts"]
        if isinstance(facts, str):
            import json
            facts = json.loads(facts)
        self.assertEqual(facts["projection"]["market_margin"], -12.5)
        self.assertEqual(facts["projection"]["market_line"], 12.5)

    def test_refresh_passes_match_date_to_historical_effects(self):
        match_id = self._match(vegas_spread=4.5)
        self._pick(match_id)
        with patch.object(refresh_mod.insight_writer, "historical_effects", return_value={}) as effects:
            pick = self._refreshed(match_id)
        self.assertEqual(pick["line_info"], "4.5")
        self.assertTrue(effects.called)
        _args, kwargs = effects.call_args
        self.assertEqual(kwargs.get("before_date"), "2026-12-25")


if __name__ == "__main__":
    unittest.main()
