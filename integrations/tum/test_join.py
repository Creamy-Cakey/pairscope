"""End-to-end tests with synthetic poses and the compiled MoonBit tool."""
import csv
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

SCRIPT = Path(__file__).with_name("join.py").resolve()
POSE = "  1.2500\t-4e-3 0 0 0 0 1"
A = ["1700000000.004997001" + POSE, "1700000001.000000001" + POSE]
B = ["1700000000.000000001" + POSE, "1700000000.010000001" + POSE, A[1]]


class JoinTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory(prefix="TUM private ")
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.a = self.folder / "private-A.txt"
        self.b = self.folder / "private-B.txt"
        self.out = self.folder / "pairs"
        self.a.write_bytes(("# note\r\n\r\n" + "\r\n".join(A)).encode("utf-8-sig"))
        self.b.write_text(B[0] + "\n  # note\n" + "\n".join(B[1:]), encoding="utf-8")

    def invoke(self, *args, success=True):
        p = subprocess.run([sys.executable, "-B", SCRIPT, self.a, self.b, "--out", self.out,
                            "--tolerance", "20", *args], cwd=self.folder, capture_output=True)
        self.assertEqual(p.returncode, 0 if success else 2, p.stderr)
        self.assertNotIn(b"private", p.stderr + p.stdout)
        if success:
            for file in self.out.iterdir():
                self.assertNotIn(b"private", file.read_bytes())
            return json.loads((self.out / "summary.json").read_bytes())

    def manifest(self):
        with (self.out / "pairs.csv").open(encoding="utf8", newline="") as f:
            return list(csv.DictReader(f))

    def test_nominal_preserves_pose_lines_and_source_numbers(self):
        summary = self.invoke("--jitter", "0.5")
        self.assertEqual((summary["matched"], summary["certified"], summary["exported"]), (2, 1, 2))
        self.assertEqual((self.out / "left.txt").read_text().splitlines(), A)
        self.assertEqual((self.out / "right.txt").read_text().splitlines(), [B[0], B[2]])
        first, last = self.manifest()
        self.assertEqual((first["a_line"], first["b_line"], first["delta_ns"], first["margin_ns"]),
                         ("3", "1", "-4997000", "6000"))
        self.assertEqual((last["a_line"], last["b_line"], last["margin_ns"]), ("4", "4", ""))

    def test_certified_only(self):
        s = self.invoke("--jitter", "0.003", "--certified", "--min-margin", "0.001")
        self.assertEqual((s["exported"], s["omitted"]), (1, 1))
        self.assertEqual([r["output_line"] for r in self.manifest()], ["", "1"])
        self.assertEqual((self.out / "left.txt").read_text().splitlines(), [A[1]])

    def test_exact_margin_excluded_but_irreplaceable_kept(self):
        s = self.invoke("--min-margin", "0.006")
        self.assertEqual((s["certified"], s["exported"]), (2, 1))
        self.assertEqual([r["output_line"] for r in self.manifest()], ["", "1"])

    def test_offset_affects_delta_only(self):
        self.b.write_text("1700000001.000000002" + POSE)
        s = self.invoke("--offset=-0.000001")
        self.assertEqual(s["offset_ns"], "-1")
        self.assertEqual(self.manifest()[0]["delta_ns"], "0")
        self.assertEqual((self.out / "right.txt").read_text().strip(), self.b.read_text())

    def test_no_matches_and_no_overwrite(self):
        self.b.write_text("5.1" + POSE)
        self.assertEqual(self.invoke()["exported"], 0)
        self.assertFalse(self.manifest())
        self.assertEqual((self.out / "left.txt").read_bytes(), b"")
        sentinel = self.out / "left.txt"
        sentinel.write_text("saved")
        self.invoke(success=False)
        self.assertEqual(sentinel.read_text(), "saved")

    def test_invalid_input_leaves_no_directory(self):
        for data in ("1 2", "# empty", A[1] + "\n" + A[0], "1.0000000001" + POSE,
                     "1" + POSE.replace("1.2500", "nan"), "1" + POSE.replace("1.2500", "1_250")):
            self.a.write_text(data)
            self.invoke(success=False)
            self.assertFalse(self.out.exists())


if __name__ == "__main__":
    unittest.main()
