"""Exercise the public Node batch process. Run from the PairScope root with -B."""
import json
import subprocess
import sys
import unittest

import score


def session(name, events):
    return dict(id=name, observed_ms=[[0, 2000]], classes=events)


def samples(labels, predictions):
    return dict(reference=labels, baseline=[], candidate=predictions)


class SwingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        raw = subprocess.check_output(
            [sys.executable, "-B", str(score.HERE / "score.py"), "--json"], cwd=score.HERE)
        cls.demo = json.loads(raw)

    def lookup(self, section, **fields):
        found = [r for r in self.demo[section] if all(r[k] == v for k, v in fields.items())]
        self.assertEqual(len(found), 1)
        return found[0]

    def test_greedy_trap_and_equal_cost_witness(self):
        r = self.lookup("trials", session="range-A", label="drive", tolerance_ms=1500,
                        model="candidate")["score"]
        self.assertEqual((r["tp"], r["fp"], r["fn"]), (3, 1, 0))
        self.assertEqual(r["pairs"][:2], [[1, 1, "1400000000", 1], [2, 2, "1200000000", 1]])
        self.assertEqual(r["pairs"][2][3], 2)
        self.assertEqual(r["forced_count"], 2)
        self.assertEqual(sorted([r["pairs"][2][1], *r["contested"]]), [3, 4])
        self.assertEqual(r["outside"], [])
        self.assertAlmostEqual(r["f1"], 6 / 7)

    def test_missing_predictions_are_scored(self):
        r = self.lookup("trials", session="range-B", label="practice", span=1, tolerance_ms=500,
                        model="baseline")["score"]
        self.assertEqual((r["tp"], r["fp"], r["fn"]), (0, 0, 1))
        self.assertEqual((r["precision"], r["recall"], r["f1"]), (None, 0, 0))
        self.assertIsNone(r["p50_signed"])
        empty = self.lookup("trials", session="range-B", label="practice", span=2, tolerance_ms=500,
                            model="baseline")["score"]
        self.assertIsNone(empty["f1"])

    def test_no_bridging_an_unobserved_gap(self):
        skipped = self.lookup("excluded", session="range-B", label="drive")
        self.assertEqual([skipped[k] for k in score.STREAMS], [1, 1, 1])
        # 7999 and 8500 are just 501 ms apart, but on opposite sides of an occlusion.
        spans = [self.lookup("trials", session="range-B", label="drive", model="candidate",
                             tolerance_ms=1500, span=k)["score"] for k in [1, 2]]
        self.assertEqual(spans[0]["missed"], [1])
        self.assertEqual(spans[1]["outside"], [1])
        self.assertEqual(spans[1]["tp"], 1)

    def test_no_cross_session_or_cross_class_join(self):
        data = dict(tolerances_ms=[0], sessions=[
            session("first", {"drive": samples([1000], []), "practice": samples([], [1000])}),
            session("next", {"drive": samples([], [1000])})])
        report = score.evaluate(data)
        totals = next(r for r in report["summary"] if r["model"] == "candidate" and r["session"] is None)
        self.assertEqual((totals["tp"], totals["fp"], totals["fn"]), (0, 2, 1))

    def test_micro_averages_and_pooled_delays(self):
        self.assertEqual(len(self.demo["trials"]), 20)
        a = self.lookup("summary", session=None, model="candidate", tolerance_ms=1500)
        b = self.lookup("summary", session=None, model="baseline", tolerance_ms=1500)
        tight = self.lookup("summary", session=None, model="candidate", tolerance_ms=500)
        self.assertEqual((a["tp"], a["fp"], a["fn"]), (5, 2, 1))
        self.assertEqual((a["precision"], a["recall"], a["f1"]), (5 / 7, 5 / 6, 10 / 13))
        self.assertEqual((a["contested_fp"], a["ambiguous"]), (1, 1))
        self.assertEqual((a["p50_signed_ms"], a["p95_absolute_ms"]), (1100, 1400))
        self.assertEqual((b["f1"], tight["f1"]), (0.4, 4 / 13))

    def test_half_open_boundary_and_empty_inputs(self):
        case = session("x", {"drive": samples([0, 1000, 2000], [1000, 2000])})
        case["observed_ms"] = [[0, 1000], [1000, 2000]]
        rows, excluded = score.segments(dict(tolerances_ms=[1000], sessions=[case]))
        self.assertEqual([r[3]["reference"] for r in rows], ["0", "1000"])
        self.assertEqual([r[3]["candidate"] for r in rows], ["", "1000"])
        self.assertEqual(excluded[0]["reference"], 1)

    def test_invalid_manifests_fail_before_scoring(self):
        case = session("x", {"drive": samples([1], [])})
        for bad in [[case, case], [dict(case, observed_ms=[[0, 10], [9, 30]])],
                    [session("x", {"drive": samples([2, 1], [])})],
                    [session("x", {"drive": samples([], [True])})],
                    [session("x", {"drive": {"reference": []}})]]:
            with self.assertRaises(ValueError):
                score.segments(dict(tolerances_ms=[1], sessions=bad))
        with self.assertRaises(ValueError):
            json.loads('{"classes":1,"classes":2}', object_pairs_hook=score.unique_keys)


if __name__ == "__main__":
    unittest.main()
