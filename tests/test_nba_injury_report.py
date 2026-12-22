import os
import pickle
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch
from zoneinfo import ZoneInfo

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import nba_injury_report as inj

ET = ZoneInfo("America/New_York")
UTC = timezone.utc

SAMPLE_LAYOUT = """
                                         Injury Report: 12/21/26 05:00 PM

Game Date    Game Time    Matchup   Team                        Player Name        Current Status   Reason

12/21/2026   07:00 (ET)   NYK@CLE   New York Knicks             Brunson, Jalen     Out              Injury/Illness - Left Wrist Soreness

                                                                Clarkson, Jordan   Questionable     Injury/Illness - Right Plantar Fasciitis

                                                                                                    Injury/Illness - Low Back Stress
                                                                Tomlin, Nae'Qwan   Out
                                                                                                    Reaction

                                    Cleveland Cavaliers         Austin, Zack       Doubtful         G League - Two-Way

                                                                Watson, Peyton     Questionable     Injury/Illness - Low Back Soreness

                          PHI@CHA   Philadelphia 76ers          Barlow, Dominick   Probable         Injury/Illness - Illness

                                                                Embiid, Joel       Out              Injury/Illness - Left Ankle Sprain

                                                                Love, Caleb        Available        G League - Two-Way

                                    Charlotte Hornets           Ball, LaMelo       Out              Injury/Illness - Left Ankle

                                                          Page 1 of 2
               Injury Report: 12/21/26 05:00 PM
                                   Bridges, Miles      Out   Injury/Illness - Right Ankle

07:30 (ET)   CHI@MIA   Chicago Bulls                  Claxton, Nic        Probable
                                                                                         Soreness / Tightness

                       Miami Heat                     Butler III, Jimmy   Out            Injury/Illness - Right ACL

08:00 (ET)   DET@OKC   Detroit Pistons                                                   NOT YET SUBMITTED

                       Oklahoma City Thunder                                             NOT YET SUBMITTED

10:30 (ET)   DAL@GSW   Dallas Mavericks               Lively II, Dereck   Out            Injury/Illness - Right Foot Surgery

                       Golden State Warriors          Curry, Stephen      Questionable   Injury/Illness - Right Elbow
"""


def _utc(year, month, day, hour, minute=0):
    return datetime(year, month, day, hour, minute, tzinfo=UTC)


class NormPlayerNameTests(unittest.TestCase):
    def test_last_first_and_first_last_normalize_the_same(self):
        self.assertEqual(inj.norm_player_name("Tatum, Jayson"), inj.norm_player_name("Jayson Tatum"))

    def test_strips_suffixes_and_punctuation(self):
        self.assertEqual(inj.norm_player_name("Butler III, Jimmy"), "jimmy butler")
        self.assertEqual(inj.norm_player_name("Jimmy Butler III"), "jimmy butler")
        self.assertEqual(inj.norm_player_name("Brown Jr., Mikel"), "mikel brown")
        self.assertEqual(inj.norm_player_name("P.J. Washington"), inj.norm_player_name("Washington, P.J."))


class ParseInjuryTextTests(unittest.TestCase):
    def test_parses_header_date_and_minutes(self):
        report_date, report_min, rows = inj.parse_injury_text(SAMPLE_LAYOUT)
        self.assertEqual(report_date, "2026-12-21")
        self.assertEqual(report_min, 17 * 60)
        self.assertGreaterEqual(len(rows), 10)

    def test_parses_multiple_games_teams_and_statuses(self):
        _date, _mins, rows = inj.parse_injury_text(SAMPLE_LAYOUT)
        by_player = {row["player_norm"]: row for row in rows}
        self.assertEqual(by_player["jalen brunson"]["status"], "Out")
        self.assertEqual(by_player["jalen brunson"]["team_code"], "NYK")
        self.assertEqual(by_player["jalen brunson"]["matchup"], "NYK@CLE")
        self.assertEqual(by_player["peyton watson"]["status"], "Questionable")
        self.assertEqual(by_player["peyton watson"]["team_code"], "CLE")
        self.assertEqual(by_player["dominick barlow"]["status"], "Probable")
        self.assertEqual(by_player["caleb love"]["status"], "Available")
        self.assertEqual(by_player["zack austin"]["status"], "Doubtful")
        self.assertEqual(by_player["jimmy butler"]["team_code"], "MIA")
        self.assertEqual(by_player["dereck lively"]["team_code"], "DAL")
        self.assertEqual(by_player["stephen curry"]["team_code"], "GSW")

    def test_handles_wrapped_reason_lines_without_dropping_players(self):
        _date, _mins, rows = inj.parse_injury_text(SAMPLE_LAYOUT)
        names = {row["player_norm"] for row in rows}
        self.assertIn("nae'qwan tomlin", names)
        self.assertIn("nic claxton", names)
        tomlin = next(row for row in rows if row["player_norm"] == "nae'qwan tomlin")
        self.assertEqual(tomlin["status"], "Out")
        self.assertEqual(tomlin["team_code"], "NYK")

    def test_tracks_not_yet_submitted_teams(self):
        _date, _mins, rows = inj.parse_injury_text(SAMPLE_LAYOUT)
        unsubmitted = {
            row["team_code"]
            for row in rows
            if str(row.get("status") or "").upper() in {"NOT_YET_SUBMITTED", "NOT YET SUBMITTED"}
        }
        self.assertIn("DET", unsubmitted)
        self.assertIn("OKC", unsubmitted)
        player_teams = {
            row["team_code"]
            for row in rows
            if row.get("player_norm")
        }
        self.assertNotIn("DET", player_teams)
        self.assertNotIn("OKC", player_teams)

    def test_handles_all_thirty_team_names(self):
        self.assertEqual(len(inj.TEAM_NAME_TO_CODE), 30)
        lines = ["Injury Report: 01/02/26 01:15 PM", ""]
        for i, (name, code) in enumerate(sorted(inj.TEAM_NAME_TO_CODE.items())):
            opp_name, opp_code = list(inj.TEAM_NAME_TO_CODE.items())[(i + 1) % 30]
            lines.append(f"01/02/2026   07:00 (ET)   {code}@{opp_code}   {name}   Alpha, Player   Out   Injury")
            lines.append(f"                                    {opp_name}   Beta, Player   Available   Rest")
        _date, report_min, rows = inj.parse_injury_text("\n".join(lines))
        self.assertEqual(report_min, 13 * 60 + 15)
        found = {row["team_code"] for row in rows}
        self.assertEqual(found, set(inj.TEAM_NAME_TO_CODE.values()))


class SelectReportSlotsTests(unittest.TestCase):
    def test_returns_newest_slots_strictly_before_tipoff_and_not_after_as_of(self):
        tipoff = datetime(2026, 12, 21, 19, 0, tzinfo=ET).astimezone(UTC)  # 7:00 PM ET
        as_of = datetime(2026, 12, 21, 18, 10, tzinfo=ET).astimezone(UTC)
        slots = inj.select_report_slots(tipoff, as_of)
        self.assertTrue(slots)
        self.assertEqual(slots, sorted(slots, key=lambda item: inj.slot_datetime_et(item[0], item[1]), reverse=True))
        for date_et, slot in slots:
            slot_dt = inj.slot_datetime_et(date_et, slot)
            self.assertLess(slot_dt, tipoff.astimezone(ET))
            self.assertLessEqual(slot_dt, as_of.astimezone(ET))

    def test_excludes_slot_at_exact_tipoff(self):
        tipoff = datetime(2026, 12, 21, 19, 0, tzinfo=ET).astimezone(UTC)
        as_of = datetime(2026, 12, 21, 21, 0, tzinfo=ET).astimezone(UTC)
        slots = inj.select_report_slots(tipoff, as_of)
        labels = {(d, s) for d, s in slots}
        self.assertNotIn(("2026-12-21", "07PM"), labels)
        self.assertNotIn(("2026-12-21", "07_00PM"), labels)
        self.assertTrue(any(slot in ("06PM", "06_00PM", "06_45PM") for _d, slot in slots))

    def test_excludes_slots_after_as_of(self):
        tipoff = datetime(2026, 12, 21, 22, 0, tzinfo=ET).astimezone(UTC)
        as_of = datetime(2026, 12, 21, 16, 0, tzinfo=ET).astimezone(UTC)
        slots = inj.select_report_slots(tipoff, as_of)
        for date_et, slot in slots:
            self.assertLessEqual(inj.slot_datetime_et(date_et, slot), as_of.astimezone(ET))
        self.assertFalse(
            any(date == "2026-12-21" and slot in ("05PM", "05_00PM", "05_15PM") for date, slot in slots)
        )


class InjuryLoadTests(unittest.TestCase):
    def test_status_weights_and_default_player_stats(self):
        entries = [
            {"player_norm": "out guy", "status": "Out"},
            {"player_norm": "doubt guy", "status": "Doubtful"},
            {"player_norm": "q guy", "status": "Questionable"},
            {"player_norm": "prob guy", "status": "Probable"},
            {"player_norm": "avail guy", "status": "Available"},
        ]
        load = inj.compute_injury_load(entries)
        self.assertAlmostEqual(load["out_gs"], 8.0 * 1.0 + 8.0 * 0.75)
        self.assertAlmostEqual(load["out_pts"], 10.0 * 1.0 + 10.0 * 0.75)
        self.assertAlmostEqual(load["q_gs"], 8.0 * 0.5)
        self.assertAlmostEqual(load["q_pts"], 10.0 * 0.5)

    def test_uses_player_stats_when_present(self):
        entries = [{"player_norm": "star player", "status": "Out"}]
        stats = {"star player": {"gs": 20.0, "pts": 28.0}}
        load = inj.compute_injury_load(entries, stats)
        self.assertAlmostEqual(load["out_gs"], 20.0)
        self.assertAlmostEqual(load["out_pts"], 28.0)


class FetchAndExtractTests(unittest.TestCase):
    def test_fetch_returns_none_on_404_timeout_and_non_pdf(self):
        class FakeResp:
            def __init__(self, status, content):
                self.status_code = status
                self.content = content

        def fake_get(url, timeout=8.0, headers=None):
            if "404" in url:
                return FakeResp(404, b"missing")
            if "xml" in url:
                return FakeResp(403, b"<?xml nope")
            raise inj.requests.Timeout("slow")

        with patch.object(inj.requests, "get", side_effect=fake_get):
            self.assertIsNone(inj.fetch_report_pdf("https://example.test/404.pdf"))
            self.assertIsNone(inj.fetch_report_pdf("https://example.test/xml.pdf"))
            self.assertIsNone(inj.fetch_report_pdf("https://example.test/timeout.pdf"))

    def test_fetch_accepts_pdf_header(self):
        class FakeResp:
            status_code = 200
            content = b"%PDF-1.4 fake"

        with patch.object(inj.requests, "get", return_value=FakeResp()):
            self.assertEqual(inj.fetch_report_pdf("https://example.test/ok.pdf"), b"%PDF-1.4 fake")

    def test_extract_pdf_text_handles_missing_pdftotext_and_errors(self):
        self.assertIsNone(inj.extract_pdf_text(b"%PDF-1.4", pdftotext_bin="/no/such/pdftotext"))
        self.assertIsNone(inj.extract_pdf_text(b"not-a-pdf"))


class PregameFallbackTests(unittest.TestCase):
    def setUp(self):
        inj.clear_report_cache()

    def _assert_fallback(self, result):
        self.assertEqual(result["injury_source"], "fallback_unavailable")
        for key in (
            "home_out_gs", "home_out_pts", "home_q_gs", "home_q_pts", "home_ret_gs", "home_ret_pts",
            "away_out_gs", "away_out_pts", "away_q_gs", "away_q_pts", "away_ret_gs", "away_ret_pts",
            "diff_out_gs", "diff_out_pts", "diff_q_gs", "diff_q_pts", "diff_ret_gs", "diff_ret_pts",
            "sum_out_gs", "sum_out_pts", "sum_q_gs", "sum_q_pts", "sum_ret_gs", "sum_ret_pts",
        ):
            self.assertEqual(result[key], 0.0)

    def test_404_timeout_missing_pdftotext_and_corrupt_pdf_are_safe_fallbacks(self):
        game = datetime(2026, 12, 21, 0, 0, tzinfo=ET).astimezone(UTC)
        as_of = datetime(2026, 12, 21, 18, 0, tzinfo=ET).astimezone(UTC)

        def fetch_404(url, timeout=8.0):
            return None

        result = inj.get_pregame_injuries(game, "CLE", "NYK", as_of_utc=as_of, fetcher=fetch_404)
        self._assert_fallback(result)

        def fetch_timeout(url, timeout=8.0):
            raise TimeoutError("boom")

        result = inj.get_pregame_injuries(game, "CLE", "NYK", as_of_utc=as_of, fetcher=fetch_timeout)
        self._assert_fallback(result)

        def fetch_corrupt(url, timeout=8.0):
            return b"%PDF-1.4 corrupt"

        with patch.object(inj, "extract_pdf_text", return_value=None):
            result = inj.get_pregame_injuries(game, "CLE", "NYK", as_of_utc=as_of, fetcher=fetch_corrupt)
        self._assert_fallback(result)

        with patch.object(inj, "extract_pdf_text", side_effect=FileNotFoundError("pdftotext")):
            result = inj.get_pregame_injuries(
                game, "CLE", "NYK", as_of_utc=as_of, fetcher=lambda url, timeout=8.0: b"%PDF-1.4"
            )
        self._assert_fallback(result)

    def test_future_game_without_report_falls_back(self):
        game = datetime.now(UTC) + timedelta(days=3)
        result = inj.get_pregame_injuries(
            game, "BOS", "NYK", as_of_utc=datetime.now(UTC), fetcher=lambda url, timeout=8.0: None
        )
        self._assert_fallback(result)

    def test_successful_parse_sets_nba_official_pdf_and_team_loads(self):
        game = datetime(2026, 12, 21, 19, 0, tzinfo=ET).astimezone(UTC)
        as_of = datetime(2026, 12, 21, 18, 0, tzinfo=ET).astimezone(UTC)
        pdf = b"%PDF-1.4 sample"

        def fetcher(url, timeout=8.0):
            return pdf

        with patch.object(inj, "extract_pdf_text", return_value=SAMPLE_LAYOUT):
            result = inj.get_pregame_injuries(game, "CLE", "NY", as_of_utc=as_of, fetcher=fetcher)
        self.assertEqual(result["injury_source"], "nba_official_pdf")
        # NYK: Brunson Out (8/10), Clarkson Q (4/5), Tomlin Out (8/10)
        self.assertAlmostEqual(result["away_out_gs"], 16.0)
        self.assertAlmostEqual(result["away_q_gs"], 4.0)
        # CLE: Austin Doubtful 0.75*8, Watson Q 0.5*8
        self.assertAlmostEqual(result["home_out_gs"], 6.0)
        self.assertAlmostEqual(result["home_q_gs"], 4.0)
        self.assertAlmostEqual(result["diff_out_gs"], result["home_out_gs"] - result["away_out_gs"])
        self.assertAlmostEqual(result["sum_q_gs"], result["home_q_gs"] + result["away_q_gs"])

    def test_cache_avoids_redownloading_same_daily_pdf(self):
        game = datetime(2026, 12, 21, 19, 0, tzinfo=ET).astimezone(UTC)
        as_of = datetime(2026, 12, 21, 18, 0, tzinfo=ET).astimezone(UTC)
        calls = []

        def fetcher(url, timeout=8.0):
            calls.append(url)
            return b"%PDF-1.4 sample"

        with patch.object(inj, "extract_pdf_text", return_value=SAMPLE_LAYOUT):
            inj.get_pregame_injuries(game, "CLE", "NYK", as_of_utc=as_of, fetcher=fetcher)
            first = len(calls)
            inj.get_pregame_injuries(game, "MIA", "CHI", as_of_utc=as_of, fetcher=fetcher)
        self.assertGreater(first, 0)
        self.assertEqual(len(calls), first)

    def test_partial_not_yet_submitted_pdf_is_rejected(self):
        game = datetime(2026, 12, 21, 20, 0, tzinfo=ET).astimezone(UTC)
        as_of = datetime(2026, 12, 21, 18, 0, tzinfo=ET).astimezone(UTC)
        layout = """
                                         Injury Report: 12/21/26 05:00 PM

Game Date    Game Time    Matchup   Team                        Player Name        Current Status   Reason

12/21/2026   08:00 (ET)   DET@OKC   Detroit Pistons             Cunningham, Cade   Out              Injury/Illness - Left Knee

                       Oklahoma City Thunder                                             NOT YET SUBMITTED
"""

        def fetcher(url, timeout=8.0):
            return b"%PDF-1.4 sample"

        with patch.object(inj, "extract_pdf_text", return_value=layout):
            result = inj.get_pregame_injuries(
                game, "OKC", "DET", as_of_utc=as_of, fetcher=fetcher
            )
        self.assertNotEqual(result["injury_source"], "nba_official_pdf")
        self.assertEqual(result["injury_source"], "fallback_unavailable")
        self.assertEqual(result["away_out_gs"], 0.0)
        self.assertEqual(result["home_out_gs"], 0.0)


def _layout_with_header(header_line: str) -> str:
    return SAMPLE_LAYOUT.replace("Injury Report: 12/21/26 05:00 PM", header_line)


class HeaderTimeValidationTests(unittest.TestCase):
    def setUp(self):
        inj.clear_report_cache()
        self.tipoff = datetime(2026, 12, 21, 19, 0, tzinfo=ET).astimezone(UTC)
        self.as_of = datetime(2026, 12, 21, 18, 0, tzinfo=ET).astimezone(UTC)
        self.pdf = b"%PDF-1.4 sample"

    def _fetch(self, layout):
        def fetcher(url, timeout=8.0):
            return self.pdf

        with patch.object(inj, "extract_pdf_text", return_value=layout):
            return inj.get_pregame_injuries(
                self.tipoff, "CLE", "NYK", as_of_utc=self.as_of, fetcher=fetcher
            )

    def test_pdf_with_missing_header_time_is_rejected(self):
        layout = _layout_with_header("Injury Report")
        result = self._fetch(layout)
        self.assertEqual(result["injury_source"], "fallback_unavailable")
        self.assertEqual(result["diff_out_gs"], 0.0)

    def test_pdf_with_header_time_at_or_after_tipoff_is_rejected(self):
        at_tip = self._fetch(_layout_with_header("Injury Report: 12/21/26 07:00 PM"))
        self.assertEqual(at_tip["injury_source"], "fallback_unavailable")
        inj.clear_report_cache()
        after_tip = self._fetch(_layout_with_header("Injury Report: 12/21/26 07:30 PM"))
        self.assertEqual(after_tip["injury_source"], "fallback_unavailable")

    def test_pdf_with_header_time_after_as_of_is_rejected(self):
        result = self._fetch(_layout_with_header("Injury Report: 12/21/26 06:30 PM"))
        self.assertEqual(result["injury_source"], "fallback_unavailable")
        self.assertEqual(result["home_out_gs"], 0.0)

    def test_pdf_with_header_time_before_tipoff_and_not_after_as_of_is_accepted(self):
        result = self._fetch(_layout_with_header("Injury Report: 12/21/26 05:00 PM"))
        self.assertEqual(result["injury_source"], "nba_official_pdf")
        self.assertAlmostEqual(result["away_out_gs"], 16.0)
        self.assertEqual(result["report_date"], "2026-12-21")

    def test_invalid_newer_header_falls_back_to_earlier_valid_slot(self):
        older = _layout_with_header("Injury Report: 12/21/26 04:00 PM")
        newer = _layout_with_header("Injury Report: 12/21/26 07:00 PM")

        def fetcher(url, timeout=8.0):
            return self.pdf

        def fake_extract(pdf_bytes, pdftotext_bin="pdftotext", timeout=10.0):
            # Newest candidate slots are tried first; return a post-tip header
            # until an earlier 04PM-or-before URL is requested.
            return newer

        calls = {"n": 0}

        def extract_by_order(pdf_bytes, pdftotext_bin="pdftotext", timeout=10.0):
            calls["n"] += 1
            return newer if calls["n"] == 1 else older

        with patch.object(inj, "extract_pdf_text", side_effect=extract_by_order):
            result = inj.get_pregame_injuries(
                self.tipoff, "CLE", "NYK", as_of_utc=self.as_of, fetcher=fetcher
            )
        self.assertEqual(result["injury_source"], "nba_official_pdf")
        self.assertEqual(result["report_date"], "2026-12-21")
        self.assertGreaterEqual(calls["n"], 2)


class PlayerStatsLoaderTests(unittest.TestCase):
    def test_missing_file_returns_empty_dict(self):
        self.assertEqual(inj.load_player_stats("/no/such/player_impact_map.pkl"), {})

    def test_loads_normalized_gs_pts_from_repo_map(self):
        stats = inj.load_player_stats("player_impact_map.pkl")
        self.assertTrue(stats)
        tatum = stats[inj.norm_player_name("Tatum, Jayson")]
        self.assertIn("gs", tatum)
        self.assertIn("pts", tatum)
        self.assertGreater(tatum["gs"], 0.0)
        unknown_gs, unknown_pts = inj._player_gs_pts("not a real player", stats)
        self.assertAlmostEqual(unknown_gs, inj.DEFAULT_GS)
        self.assertAlmostEqual(unknown_pts, inj.DEFAULT_PTS)
        known_gs, _known_pts = inj._player_gs_pts(inj.norm_player_name("Jayson Tatum"), stats)
        self.assertAlmostEqual(known_gs, tatum["gs"])
        self.assertNotAlmostEqual(known_gs, inj.DEFAULT_GS)

    def test_scalar_impact_values_scale_pts_with_gs(self):
        payload = {
            "Role Player": 8.0,
            "Star Player": 20.0,
            "Bench Player": 4.0,
            "Dict Star": {"gs": 16.0, "pts": 22.5},
        }
        with tempfile.NamedTemporaryFile(suffix=".pkl", delete=False) as handle:
            path = handle.name
            pickle.dump(payload, handle)
        try:
            stats = inj.load_player_stats(path)
        finally:
            os.unlink(path)

        role = stats[inj.norm_player_name("Role Player")]
        star = stats[inj.norm_player_name("Star Player")]
        bench = stats[inj.norm_player_name("Bench Player")]
        explicit = stats[inj.norm_player_name("Dict Star")]

        self.assertAlmostEqual(role["gs"], 8.0)
        self.assertAlmostEqual(role["pts"], 10.0)
        self.assertAlmostEqual(star["gs"], 20.0)
        self.assertAlmostEqual(star["pts"], 25.0)
        self.assertAlmostEqual(bench["gs"], 4.0)
        self.assertAlmostEqual(bench["pts"], 5.0)
        self.assertNotAlmostEqual(star["pts"], role["pts"])
        self.assertNotAlmostEqual(star["pts"], inj.DEFAULT_PTS)
        self.assertAlmostEqual(explicit["pts"], 22.5)

        star_gs, star_pts = inj._player_gs_pts(inj.norm_player_name("Star Player"), stats)
        self.assertAlmostEqual(star_gs, 20.0)
        self.assertAlmostEqual(star_pts, 25.0)


RETURNING_LAYOUT = """
                                         Injury Report: 12/21/26 05:00 PM

Game Date    Game Time    Matchup   Team                        Player Name        Current Status   Reason

12/21/2026   07:00 (ET)   NYK@CLE   New York Knicks             Brunson, Jalen     Available        Injury/Illness - Left Wrist Soreness

                                                                Clarkson, Jordan   Questionable     Injury/Illness - Right Plantar Fasciitis

                                    Cleveland Cavaliers         Allen, Jarrett     Out              Injury/Illness - Left Knee

                                                                Garland, Darius    Probable         Injury/Illness - Right Back
"""


class ReturningPlayerTests(unittest.TestCase):
    def setUp(self):
        inj.clear_report_cache()
        self.tipoff = datetime(2026, 12, 21, 19, 0, tzinfo=ET).astimezone(UTC)
        self.as_of = datetime(2026, 12, 21, 18, 0, tzinfo=ET).astimezone(UTC)
        self.stats = {
            "jalen brunson": {"gs": 19.3, "pts": 26.0},
            "jordan clarkson": {"gs": 12.0, "pts": 17.0},
            "jarrett allen": {"gs": 14.0, "pts": 16.0},
            "darius garland": {"gs": 15.5, "pts": 21.0},
            "donovan mitchell": {"gs": 18.0, "pts": 24.0},
        }

    def _fetch(self, layout, **kwargs):
        def fetcher(url, timeout=8.0):
            return b"%PDF-1.4 sample"

        with patch.object(inj, "extract_pdf_text", return_value=layout):
            return inj.get_pregame_injuries(
                self.tipoff,
                "CLE",
                "NYK",
                as_of_utc=self.as_of,
                player_stats=self.stats,
                fetcher=fetcher,
                **kwargs,
            )

    def test_available_status_counts_as_returning_player(self):
        result = self._fetch(RETURNING_LAYOUT)
        self.assertEqual(result["injury_source"], "nba_official_pdf")
        self.assertAlmostEqual(result["away_ret_gs"], 19.3)
        self.assertAlmostEqual(result["away_ret_pts"], 26.0)
        self.assertAlmostEqual(result["home_ret_gs"], 0.0)
        self.assertAlmostEqual(result["diff_ret_gs"], result["home_ret_gs"] - result["away_ret_gs"])
        self.assertAlmostEqual(result["sum_ret_pts"], result["home_ret_pts"] + result["away_ret_pts"])
        self.assertNotEqual(result["diff_ret_gs"], 0.0)
        self.assertNotEqual(result["sum_ret_pts"], 0.0)

    def test_prior_out_players_cleared_from_todays_report_count_as_returning(self):
        result = self._fetch(
            RETURNING_LAYOUT,
            prior_out_players={"CLE": ["Mitchell, Donovan", "Garland, Darius"], "NYK": ["Clarkson, Jordan"]},
        )
        self.assertEqual(result["injury_source"], "nba_official_pdf")
        # Brunson Available (19.3/26) plus Garland previously Out and now Probable (15.5/21).
        # Mitchell was Out last game and is absent from today's Out/Doubtful/Questionable list.
        self.assertAlmostEqual(result["away_ret_gs"], 19.3)
        self.assertAlmostEqual(result["home_ret_gs"], 15.5 + 18.0)
        self.assertAlmostEqual(result["home_ret_pts"], 21.0 + 24.0)
        self.assertAlmostEqual(result["diff_ret_gs"], (15.5 + 18.0) - 19.3)
        self.assertAlmostEqual(result["sum_ret_pts"], 26.0 + 21.0 + 24.0)
        # Clarkson is still Questionable, so he is not a returning player.
        self.assertAlmostEqual(result["away_q_gs"], 12.0 * 0.5)

    def test_pregame_payload_lists_out_and_doubtful_player_norms(self):
        result = self._fetch(RETURNING_LAYOUT)
        self.assertEqual(result["injury_source"], "nba_official_pdf")
        self.assertEqual(result["home_out_players"], ["jarrett allen"])
        self.assertEqual(result["away_out_players"], [])


class MidnightTipoffTests(unittest.TestCase):
    def setUp(self):
        inj.clear_report_cache()

    def test_et_midnight_tipoff_rejects_same_day_afternoon_report(self):
        midnight_tip = datetime(2026, 12, 21, 0, 0, tzinfo=ET).astimezone(UTC)
        as_of = datetime(2026, 12, 21, 18, 0, tzinfo=ET).astimezone(UTC)
        layout = SAMPLE_LAYOUT  # header 12/21/26 05:00 PM, after a 00:00 ET tip

        def fetcher(url, timeout=8.0):
            return b"%PDF-1.4 sample"

        with patch.object(inj, "extract_pdf_text", return_value=layout):
            result = inj.get_pregame_injuries(
                midnight_tip, "CLE", "NYK", as_of_utc=as_of, fetcher=fetcher
            )
        self.assertEqual(result["injury_source"], "fallback_unavailable")
        self.assertEqual(result["diff_out_gs"], 0.0)
        self.assertEqual(result["home_out_gs"], 0.0)

    def test_missing_tipoff_returns_fallback_unavailable(self):
        result = inj.get_pregame_injuries(
            None, "CLE", "NYK", as_of_utc=datetime(2026, 12, 21, 18, 0, tzinfo=ET).astimezone(UTC)
        )
        self.assertEqual(result["injury_source"], "fallback_unavailable")


if __name__ == "__main__":
    unittest.main()
