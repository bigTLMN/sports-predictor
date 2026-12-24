import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from publish_guard import validate_pick_publish_gate, validate_snapshot_payload  # noqa: E402


def _valid_pick(**over):
    pick = {
        "match_id": 475,
        "analysis_content": (
            "## The Call\n"
            "The market has NY at +4.5 (implied margin -4.5, 37% win probability). "
            "Our model projects a -4.4 margin for NY (equivalent line +4.4, 37% to win), "
            "a same-convention margin edge of +0.1 points (-4.4 - (-4.5)), in favour of the cover.\n"
            "## Season So Far\nNY is 16-15.\n"
            "## Schedule & Rest\nNY has one day off.\n"
        ),
        "analysis_content_zh": (
            "## 結論\n"
            "市場開 NY +4.5（市場隱含淨勝 -4.5 分、勝率 37%）；模型預測 NY 淨勝 -4.4 分"
            "（換算盤口 +4.4、勝率 37%），同口徑淨勝差 +0.1 分（-4.4 − (-4.5)），有利於過盤。\n"
            "## 本季至今\nNY 戰績 16-15。\n"
            "## 賽程與休息\nNY 休一天。\n"
        ),
        "analysis_facts": {
            "profile_games": 0,
            "profile_through": None,
            "league_teams": 0,
            "rows": [],
            "projection": {
                "model_margin": -4.4,
                "market_margin": -4.5,
                "edge": 0.1,
                "market_line": 4.5,
                "model_line": 4.4,
            },
        },
        "matches": {"date": "2026-12-25"},
    }
    pick.update(over)
    return pick


class PublishGuardTests(unittest.TestCase):
    def test_valid_same_convention_pick_passes(self):
        self.assertEqual(validate_pick_publish_gate(_valid_pick(), "2026-12-25"), [])

    def test_valid_current_season_profile_passes(self):
        pick = _valid_pick()
        pick["analysis_content"] += "## Statistical Profile\nOver the last 10 games.\n"
        pick["analysis_content_zh"] += "## 數據體質\n看近 10 場有紀錄的比賽。\n"
        pick["analysis_facts"] = {
            "profile_games": 10,
            "profile_through": "2026-12-20",
            "league_teams": 30,
            "rows": [{"key": "net", "avg": 0.1, "rec": 2.0, "opp": -1.0}],
            "projection": pick["analysis_facts"]["projection"],
        }
        self.assertEqual(validate_pick_publish_gate(pick, "2026-12-25"), [])

    def test_edge_mismatch_is_blocked(self):
        pick = _valid_pick()
        pick["analysis_facts"]["projection"]["edge"] = 4.4
        errors = validate_pick_publish_gate(pick, "2026-12-25")
        self.assertTrue(any("edge" in e for e in errors))

    def test_one_tenth_edge_mismatch_is_blocked(self):
        pick = _valid_pick()
        pick["analysis_facts"]["projection"]["model_margin"] = -4.5
        pick["analysis_facts"]["projection"]["market_margin"] = -4.5
        pick["analysis_facts"]["projection"]["model_line"] = 4.5
        pick["analysis_facts"]["projection"]["market_line"] = 4.5
        pick["analysis_facts"]["projection"]["edge"] = 0.1
        errors = validate_pick_publish_gate(pick, "2026-12-25")
        self.assertTrue(any("edge" in e for e in errors))

    def test_line_edge_mismatch_of_one_tenth_is_blocked(self):
        pick = _valid_pick()
        pick["analysis_facts"]["projection"]["market_line"] = 4.5
        pick["analysis_facts"]["projection"]["model_line"] = 4.5
        pick["analysis_facts"]["projection"]["edge"] = 0.1
        errors = validate_pick_publish_gate(pick, "2026-12-25")
        self.assertTrue(errors)

    def test_line_margin_sign_mismatch_is_blocked(self):
        pick = _valid_pick()
        pick["analysis_facts"]["projection"]["market_line"] = -4.5
        errors = validate_pick_publish_gate(pick, "2026-12-25")
        self.assertTrue(errors)

    def test_market_line_without_model_line_still_checks_margin_sign(self):
        pick = _valid_pick()
        pick["analysis_facts"]["projection"]["model_line"] = None
        pick["analysis_facts"]["projection"]["market_line"] = -4.5
        errors = validate_pick_publish_gate(pick, "2026-12-25")
        self.assertTrue(any("market_line" in e and "market_margin" in e for e in errors))

    def test_model_line_without_market_line_still_checks_margin_sign(self):
        pick = _valid_pick()
        pick["analysis_facts"]["projection"]["market_line"] = None
        pick["analysis_facts"]["projection"]["model_line"] = -4.4
        errors = validate_pick_publish_gate(pick, "2026-12-25")
        self.assertTrue(any("model_line" in e and "model_margin" in e for e in errors))

    def test_market_line_requires_market_margin(self):
        pick = _valid_pick()
        pick["analysis_facts"]["projection"]["market_margin"] = None
        errors = validate_pick_publish_gate(pick, "2026-12-25")
        self.assertTrue(any("market_margin" in e for e in errors))

    def test_model_line_requires_model_margin(self):
        pick = _valid_pick()
        pick["analysis_facts"]["projection"]["model_margin"] = None
        errors = validate_pick_publish_gate(pick, "2026-12-25")
        self.assertTrue(any("model_margin" in e for e in errors))

    def test_profile_through_on_or_after_match_date_is_blocked(self):
        pick = _valid_pick()
        pick["analysis_content"] += "## Statistical Profile\nOver the last 10 games.\n"
        pick["analysis_content_zh"] += "## 數據體質\n看近 10 場有紀錄的比賽。\n"
        pick["analysis_facts"] = {
            "profile_games": 10,
            "profile_through": "2026-12-25",
            "league_teams": 30,
            "rows": [{"key": "net", "avg": 0.1, "rec": 2.0, "opp": -1.0}],
            "projection": pick["analysis_facts"]["projection"],
        }
        errors = validate_pick_publish_gate(pick, "2026-12-25")
        self.assertTrue(errors)
        pick["analysis_facts"]["profile_through"] = "2026-12-26"
        errors = validate_pick_publish_gate(pick, "2026-12-25")
        self.assertTrue(errors)

    def test_stale_profile_through_is_blocked_when_section_present(self):
        pick = _valid_pick()
        pick["analysis_content_zh"] += "## 數據體質\n有紀錄的比賽資料到 2026-06-13。聯盟平均 -4.7。\n"
        pick["analysis_content"] += "## Statistical Profile\nbox scores on record through 2026-06-13.\n"
        pick["analysis_facts"] = {
            "profile_games": 10,
            "profile_through": "2026-06-13",
            "league_teams": 30,
            "rows": [{"key": "net", "avg": -4.7, "rec": 11.9, "opp": 1.6}],
            "projection": pick["analysis_facts"]["projection"],
        }
        errors = validate_pick_publish_gate(pick, "2026-12-25")
        self.assertTrue(errors)

    def test_old_mixed_sign_sentence_is_blocked(self):
        pick = _valid_pick()
        pick["analysis_content_zh"] = (
            "## 結論\n市場開 NY +4.5，等於預期輸 4.5 分、勝率 37%；"
            "模型估 NY -4.4（勝率 37%），與盤口差 0.1 分，有利於過盤。\n"
        )
        errors = validate_pick_publish_gate(pick, "2026-12-25")
        self.assertTrue(any("盤口" in e or "口徑" in e or "模型估" in e or "legacy" in e.lower() or "sentence" in e.lower() or "結論" in e for e in errors) or errors)

    def test_stale_profile_strings_blocked_for_current_season(self):
        pick = _valid_pick()
        pick["analysis_content_zh"] += "有紀錄的比賽資料到 2026-06-13。聯盟平均 -4.7。\n"
        errors = validate_pick_publish_gate(pick, "2026-12-25")
        self.assertTrue(errors)

    def test_snapshot_payload_collects_errors_and_allows_clean_picks(self):
        clean = {"picks": [_valid_pick()]}
        self.assertEqual(validate_snapshot_payload(clean), [])
        dirty = _valid_pick()
        dirty["analysis_facts"]["projection"]["edge"] = 9.9
        errors = validate_snapshot_payload({"picks": [dirty]})
        self.assertTrue(errors)


if __name__ == "__main__":
    unittest.main()
