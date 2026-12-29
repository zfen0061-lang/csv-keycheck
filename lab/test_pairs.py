import csv
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stdout, redirect_stderr
from pathlib import Path

from cases import inputs, specification, documents, csv_text
from judge import baselines, expected, parse_answer, probe, score
from pairs import create, load, main, replay, run_tool, verify
from reference import solve

SIX = [("A1", "B2"), ("A2", "B1"), ("A3", "B3"), ("A4", "B4"), ("A5", "B5"), ("A6", "B5")]


class JoinTest(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)
        self.work = self.root / "two tables"
        self.export = self.root / "attempt.json"
        self.answer = self.work / "answer.csv"
        self.spec = specification()
        self.tables = inputs(self.spec)
        create(self.work, self.spec)

    def submit(self, pairs):
        self.answer.write_bytes(csv_text([("left", "right"), *pairs]).encode())
        return run_tool(self.work, "submit")

    def test_same_size_wrong_pairs(self):
        self.assertEqual(expected(self.tables), set(SIX))
        results = baselines(self.tables)
        shortcut = results["key_only"]
        self.assertFalse(shortcut["passed"])
        self.assertEqual(shortcut["submitted"], shortcut["expected"])
        self.assertEqual(shortcut["correct"], 4)
        self.assertEqual(shortcut["wrong_examples"], [["A2", "B3"], ["A3", "B2"]])
        self.assertEqual(shortcut["missing_examples"], [["A3", "B3"], ["A4", "B4"]])
        self.assertEqual(results["type_and_text"]["submitted"], 4)
        self.assertEqual(results["type_and_numeric"]["submitted"], 8)

    def test_cannot_hide_a_missing_pair_with_a_duplicate(self):
        report = self.submit(SIX[:-1] + [SIX[0]])
        self.assertFalse(report["passed"])
        self.assertEqual(
            (report["missing"], report["wrong_unique"], report["duplicate_copies"]), (1, 0, 1)
        )
        self.assertEqual(
            replay(self.work),
            {"passed": False, "first_passed": False, "replayed": 1, "submissions": 1},
        )
        self.assertTrue(self.submit(reversed(SIX))["passed"])
        self.assertEqual(
            replay(self.work),
            {"passed": True, "first_passed": False, "replayed": 2, "submissions": 2},
        )

    def test_unicode_bom_windows_newlines_and_column_validation(self):
        answer = parse_answer(b"\xef\xbb\xbfleft,right\r\nA2,B1\r\n", self.tables)
        self.assertEqual(answer, [["A2", "B1"]])
        for data in (
            b"",
            b"right,left",
            b"left,right\nA7,B1",
            b"left,right\nA1,B1,\n",
            b"left,right\nB1,A1",
            b"left,right\nA1, B1",
            b'left,right\n"A1,B1',
            b"left,right\nA1,\xff",
            b"left,right\n" + b"A2,B1\n" * 10001,
        ):
            with self.assertRaises((ValueError, csv.Error)):
                parse_answer(data, self.tables)

    def test_reference_index_and_oracle_agree_on_fresh_seeds(self):
        for seed in [*range(100), 40573, 999999]:
            case = specification(seed)
            tables = inputs(case)
            self.assertEqual(documents(tables), documents(inputs(case)))
            folder = self.root / str(seed)
            create(folder, case)
            candidate = solve(folder)
            self.assertTrue(score(tables, candidate)["passed"])
            self.assertEqual(len(candidate), len(set(candidate)))
            for report in baselines(tables).values():
                self.assertFalse(report["passed"])
                self.assertEqual(report["correct"] + report["missing"], len(candidate))

    def test_inputs_are_fixed_and_reset_is_nondestructive(self):
        with self.assertRaises(FileExistsError):
            create(self.work, specification(1))
        self.assertEqual(load(self.work)[0], self.tables)
        (self.work / "left.csv").write_bytes(b"modified")
        with self.assertRaises(ValueError):
            run_tool(self.work, "show")
        with self.assertRaises(ValueError):
            specification(census=self.work / "left.csv")
        for spec in [
            dict(self.spec, seed=True),
            specification(-1),
            specification(1000000),
            {"format": self.spec["format"], "codes": "01,02"},
            dict(self.spec, added="other"),
        ]:
            with self.assertRaises(ValueError):
                inputs(spec)

    def test_replay_detects_edits_to_answer_or_saved_score(self):
        run_tool(self.work, "show")
        self.assertTrue(self.submit(SIX)["passed"])
        stats = {"passed": True, "first_passed": True, "replayed": 2, "submissions": 1}
        self.assertEqual(replay(self.work, self.export), stats)
        self.assertEqual(verify(self.export), stats)
        self.assertNotIn(str(self.root).encode(), self.export.read_bytes())
        with self.assertRaises(FileExistsError):
            replay(self.work, self.export)
        self.answer.write_bytes(b"left,right\n")
        with self.assertRaises(ValueError):
            replay(self.work)
        self.assertTrue(verify(self.export)["passed"])
        second = self.work / "event-0002.json"
        item = json.loads(second.read_bytes())
        item["result"]["passed"] = 1
        second.write_text(json.dumps(item), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "Event 2"):
            replay(self.work)

    def test_event_names_and_final_slot_remain_available(self):
        self.submit(SIX)
        for name in ("event-0002.json", "EVENT-0002.JSON"):
            with self.assertRaisesRegex(ValueError, "reserved"):
                replay(self.work, self.work / name)
        self.assertTrue(replay(self.work)["passed"])
        for _ in range(62):
            run_tool(self.work, "show")
        with self.assertRaisesRegex(ValueError, "reserved"):
            run_tool(self.work, "show")
        self.assertTrue(self.submit(SIX)["passed"])
        self.assertEqual(
            replay(self.work),
            {"replayed": 64, "passed": True, "first_passed": True, "submissions": 2},
        )
        with self.assertRaisesRegex(ValueError, "limit"):
            self.submit(SIX)

    def test_bad_syntax_is_not_a_failed_grade(self):
        for args in (["demo", "--seed", "not-a-number"], ["new"], []):
            with self.assertRaises(SystemExit) as stopped, redirect_stderr(io.StringIO()):
                main(args)
            self.assertEqual(stopped.exception.code, 1)

    def test_replay_validates_inputs_and_actions(self):
        with self.assertRaises(ValueError):
            replay(self.work)
        run_tool(self.work, "show")
        with self.assertRaises(ValueError):
            replay(self.work)
        self.submit(SIX)
        replay(self.work, self.export)
        for field, value in [("action", "unexpected"), ("step", 2), ("result", {}), ("input", [])]:
            packet = json.loads(self.export.read_bytes())
            packet["events"][0][field] = value
            bad = self.root / f"{field}.json"
            bad.write_text(json.dumps(packet), encoding="utf-8")
            with self.assertRaises(ValueError):
                verify(bad)
        (self.work / "event-0001.json").rename(self.work / "event-0004.json")
        with self.assertRaises(ValueError):
            replay(self.work)

    def test_ambiguous_json_and_limited_terminal_encoding(self):
        shown = subprocess.run(
            [sys.executable, str(Path(__file__).with_name("pairs.py")), "show", str(self.work)],
            capture_output=True,
            env=dict(os.environ, PYTHONIOENCODING="ascii"),
            timeout=15,
            check=True,
        )
        self.assertIn("## 中文", shown.stdout.decode("utf-8"))
        self.submit(SIX)
        replay(self.work, self.export)
        ambiguous = self.export.read_bytes().replace(
            b'"passed": true', b'"passed": false, "passed": true'
        )
        self.export.write_bytes(ambiguous)
        with self.assertRaisesRegex(ValueError, "Duplicate JSON"):
            verify(self.export)

    def test_show_is_readable_and_json_is_opt_in(self):
        with redirect_stdout(io.StringIO()) as output:
            self.assertEqual(main(["show", str(self.work)]), 0)
        self.assertIn("## 中文", output.getvalue())
        self.assertIn("row,kind,key\nA1,ORDER,01", output.getvalue())
        with redirect_stdout(io.StringIO()) as output:
            self.assertEqual(main(["show", str(self.work), "--json"]), 0)
        self.assertEqual(json.loads(output.getvalue()), documents(self.tables))

    def test_cli_distinguishes_malformed_wrong_and_right(self):
        with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
            self.assertEqual(main(["submit", str(self.work)]), 1)
            self.answer.write_bytes(b"left,right\n")
            self.assertEqual(main(["submit", str(self.work)]), 2)
            self.answer.write_bytes(csv_text([("left", "right"), *SIX]).encode())
            self.assertEqual(main(["submit", str(self.work)]), 0)
            self.assertEqual(main(["replay", str(self.work), "--export", str(self.export)]), 0)
            self.assertEqual(main(["verify", str(self.export)]), 0)

    @unittest.skipUnless(shutil.which("node"), "CLI check requires Node.js 20+")
    def test_published_record_replays_without_an_exercise_folder(self):
        path = Path(__file__).with_name("example-run.json")
        self.assertEqual(
            verify(path), {"replayed": 3, "passed": True, "first_passed": True, "submissions": 1}
        )
        trial = json.loads(path.read_bytes())
        self.assertEqual(trial["events"][-1]["result"]["correct"], 19)

    @unittest.skipUnless(shutil.which("node"), "CLI check requires Node.js 20+")
    def test_probe_identifies_actual_rows_for_both_decisions(self):
        trial = run_tool(self.work, "probe")
        self.assertEqual(trial["ORDER"]["extraExamples"], [["A1", "B1"], ["A2", "B2"]])
        self.assertEqual(trial["STATE"]["extraExamples"], [["A3", "B3"], ["A4", "B4"]])
        self.submit(SIX)
        self.assertTrue(replay(self.work)["passed"])
        self.assertEqual(probe(inputs(specification(40573)))["ORDER"]["extraPairs"], 5)

    def test_web_exercise_and_grader_are_the_same_problem(self):
        page = (Path(__file__).resolve().parents[1] / "docs/six/index.html").read_text(
            encoding="utf-8"
        )
        for side, rows in self.tables.items():
            table = page.split(f'<table id="{side}"', 1)[1].split("</table>", 1)[0]
            cells = re.findall(
                r'<th scope="row">([^<]+)</th><td>([^<]+)</td><td>([^<]+)</td>', table
            )
            self.assertEqual(cells, rows)
        for index in (1, 2):
            block = page.split(f'id="candidate-{index}"', 1)[1].split("</article>", 1)[0]
            pairs = re.findall(r'data-pair="(A\d+)-(B\d+)"', block)
            self.assertEqual(len(pairs), 6)
            verdict = score(self.tables, pairs)
            if index == 1:
                self.assertEqual(verdict, baselines(self.tables)["key_only"])
            else:
                self.assertTrue(verdict["passed"])


if __name__ == "__main__":
    unittest.main()
