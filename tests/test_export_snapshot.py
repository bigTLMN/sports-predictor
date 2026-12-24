import json
import os
import tempfile
import unittest

os.environ["NBA_SQLITE_PATH"] = os.path.join(tempfile.mkdtemp(), "nba.sqlite")

import sqlite_store as store
import export_snapshot


class ExportSnapshotTests(unittest.TestCase):
    def setUp(self):
        self.conn = store.connect(os.environ["NBA_SQLITE_PATH"])

    def test_write_snapshot_writes_public_json(self):
        home = store.upsert_team(self.conn, "LAL", "Lakers", "Los Angeles Lakers", "h", 1)
        away = store.upsert_team(self.conn, "BOS", "Celtics", "Boston Celtics", "a", 2)
        match_id = store.upsert_match(self.conn, {
            "date": "2026-10-18", "start_time": "2026-10-18T23:00:00Z",
            "home_team_id": home, "away_team_id": away, "status": "STATUS_SCHEDULED",
            "home_score": 0, "away_score": 0, "period_scores": {"home": [], "away": []},
            "vegas_spread": -3.5, "vegas_total": 220.5,
        })
        store.upsert_pick(self.conn, {
            "match_id": match_id, "recommended_team_id": home, "confidence_score": 60,
            "spread_logic": "en", "spread_logic_zh": "zh", "line_info": "-3.5",
            "ou_pick": "OVER", "ou_line": 220.5, "ou_confidence": 55,
            "analysis_content": "a", "analysis_content_zh": "甲",
            "predicted_margin": 4.0, "predicted_total": 225.0, "created_at": "2026-10-17T00:00:00",
        })
        with tempfile.NamedTemporaryFile(mode="w", delete=False, suffix=".json") as tmp:
            path = tmp.name
        try:
            export_snapshot.write_snapshot(self.conn, path)
            with open(path, encoding="utf-8") as handle:
                data = json.load(handle)
            self.assertEqual(set(data), {"teams", "matches", "picks"})
            self.assertEqual(data["matches"][0]["home_team"]["code"], "LAL")
        finally:
            os.unlink(path)

    def test_snapshot_allows_unpublished_recommendation_fields(self):
        conn = store.connect(os.path.join(tempfile.mkdtemp(), "nba.sqlite"))
        home = store.upsert_team(conn, "NYK", "Knicks", "New York Knicks", "h2", 3)
        away = store.upsert_team(conn, "BKN", "Nets", "Brooklyn Nets", "a2", 4)
        match_id = store.upsert_match(conn, {
            "date": "2026-10-19", "start_time": "2026-10-19T23:00:00Z",
            "home_team_id": home, "away_team_id": away, "status": "STATUS_SCHEDULED",
            "home_score": 0, "away_score": 0, "period_scores": None,
            "vegas_spread": None, "vegas_total": None,
        })
        store.upsert_pick(conn, {
            "match_id": match_id, "recommended_team_id": None, "confidence_score": None,
            "spread_logic": "", "spread_logic_zh": "", "line_info": "",
            "ou_pick": None, "ou_line": None, "ou_confidence": None,
            "analysis_content": "a", "analysis_content_zh": "甲",
            "predicted_margin": 1.0, "predicted_total": 220.0, "created_at": "2026-10-18T00:00:00",
        })
        snap = store.export_snapshot(conn)
        pick = next(p for p in snap["picks"] if p["match_id"] == match_id)
        self.assertIsNone(pick["recommended_team_id"])
        self.assertIsNone(pick["recommended_team"])
        self.assertIsNone(pick["ou_pick"])
        self.assertIsNone(pick["ou_line"])
        self.assertIsNone(pick["ou_confidence"])

    def _scheduled_pick(self, conn, **pick_over):
        home = store.upsert_team(conn, "NY", "Knicks", "New York Knicks", "h3", 1610612752)
        away = store.upsert_team(conn, "SA", "Spurs", "San Antonio Spurs", "a3", 1610612759)
        match_id = store.upsert_match(conn, {
            "date": "2026-12-25", "start_time": "2026-12-25T00:30:00Z",
            "home_team_id": home, "away_team_id": away, "status": "STATUS_SCHEDULED",
            "home_score": 0, "away_score": 0, "period_scores": None,
            "vegas_spread": 4.5, "vegas_total": 214.5,
        })
        row = {
            "match_id": match_id, "recommended_team_id": home, "confidence_score": 50,
            "spread_logic": "en", "spread_logic_zh": "zh", "line_info": "4.5",
            "ou_pick": "UNDER", "ou_line": 214.5, "ou_confidence": 51,
            "analysis_content": (
                "## The Call\nThe market has NY at +4.5 (implied margin -4.5, 37% win probability). "
                "Our model projects a -4.4 margin for NY (equivalent line +4.4, 37% to win), "
                "a same-convention margin edge of +0.1 points (-4.4 - (-4.5)), in favour of the cover.\n"
            ),
            "analysis_content_zh": (
                "## 結論\n市場開 NY +4.5（市場隱含淨勝 -4.5 分、勝率 37%）；"
                "模型預測 NY 淨勝 -4.4 分（換算盤口 +4.4、勝率 37%），"
                "同口徑淨勝差 +0.1 分（-4.4 − (-4.5)），有利於過盤。\n"
            ),
            "analysis_facts": {
                "rows": [], "profile_through": None, "profile_games": 0, "league_teams": 0,
                "projection": {
                    "model_margin": -4.4, "market_margin": -4.5, "edge": 0.1,
                    "market_line": 4.5, "model_line": 4.4,
                },
            },
            "predicted_margin": -4.43, "predicted_total": 214.4, "created_at": "2026-12-24T00:00:00",
        }
        row.update(pick_over)
        store.upsert_pick(conn, row)
        return match_id

    def test_publish_gate_allows_clean_snapshot(self):
        conn = store.connect(os.path.join(tempfile.mkdtemp(), "nba.sqlite"))
        self._scheduled_pick(conn)
        with tempfile.NamedTemporaryFile(mode="w", delete=False, suffix=".json") as tmp:
            path = tmp.name
        try:
            export_snapshot.write_snapshot(conn, path)
            with open(path, encoding="utf-8") as handle:
                data = json.load(handle)
            self.assertEqual(len(data["picks"]), 1)
        finally:
            os.unlink(path)

    def test_publish_gate_blocks_inconsistent_snapshot(self):
        conn = store.connect(os.path.join(tempfile.mkdtemp(), "nba.sqlite"))
        self._scheduled_pick(conn, analysis_facts={
            "rows": [{"key": "net", "avg": -4.7, "rec": 11.9, "opp": 1.6}],
            "profile_through": "2026-06-13",
            "profile_games": 10,
            "league_teams": 30,
            "projection": {
                "model_margin": -4.4, "market_margin": -4.5, "edge": 9.9,
                "market_line": 4.5, "model_line": 4.4,
            },
        }, analysis_content_zh=(
            "## 結論\n市場開 NY +4.5，等於預期輸 4.5 分；模型估 NY -4.4，與盤口差 0.1 分，有利於過盤。\n"
            "## 數據體質\n有紀錄的比賽資料到 2026-06-13。聯盟平均 -4.7。\n"
        ))
        with tempfile.NamedTemporaryFile(mode="w", delete=False, suffix=".json") as tmp:
            path = tmp.name
        try:
            with self.assertRaises(ValueError):
                export_snapshot.write_snapshot(conn, path)
            self.assertFalse(os.path.exists(path) and os.path.getsize(path) > 0)
        finally:
            if os.path.exists(path):
                os.unlink(path)


if __name__ == "__main__":
    unittest.main()

