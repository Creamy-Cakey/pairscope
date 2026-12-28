"""Build the Pages payload and verify a fresh extraction of the offline kit."""
import json
import subprocess
import sys
import tempfile
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"
PAGES = ("index.html", "PairScope.html", "review.html")
KIT = "PairScope-kit.zip"
# Exact paths, including generated files. Do not sweep data directories into a release.
FILES = (
    "bin/events.mjs", "bin/input.mjs", "bin/pairscope.mjs", "bin/margins.mjs", "web/engine.js",
    "LICENSE", "licenses/MoonBit-Core-LICENSE", "licenses/MoonBit-Core-NOTICE",
    "qa/verify.mjs", "qa/verify-summary.mjs",
    "examples/camera.csv", "examples/depth.csv", "examples/rgb.csv", "examples/trigger.csv",
    "integrations/swings/README.md", "integrations/swings/demo.json",
    "integrations/swings/score.py", "integrations/swings/test_score.py",
    "integrations/tum/README.md", "integrations/tum/join.py", "integrations/tum/test_join.py",
    "bench/events/sample/reference.csv", "bench/events/sample/detections.csv",
)


def check(condition, message):
    if not condition:
        raise ValueError(message)


def payload():
    for name in (*PAGES, *FILES):
        path = (DIST if name in PAGES else ROOT) / name
        check(path.is_file() and path.resolve() == path, f"Missing or linked input: {name}")
        content = path.read_bytes()
        check(content, f"Empty input: {name}")
        if name in PAGES:
            check(b"<html" in content.lower(), f"Not an HTML document: {name}")
        if name.startswith("bench/events/"):
            check(b"CC BY 4.0" in content and b"10.5281/zenodo.11283627" in content,
                  f"Missing data attribution: {name}")
        yield name, content


def smoke_test(archive):
    # Test the actual ZIP outside the checkout, including relative engine imports.
    with tempfile.TemporaryDirectory(prefix="PairScope trial ") as temp:
        with ZipFile(archive) as kit:
            check(kit.namelist() == [*PAGES, *FILES], "Unexpected ZIP file list")
            check(kit.testzip() is None, "Archive integrity check failed")
            kit.extractall(temp)

        def run(*args, data=None):
            return subprocess.check_output(args, input=data, cwd=temp, timeout=45)

        run(sys.executable, "-B", "integrations/tum/test_join.py")
        example = json.loads(run(sys.executable, "-B", "integrations/swings/score.py", "--json"))
        totals = {(r["model"], r["tolerance_ms"]): (r["tp"], r["fp"], r["fn"])
                  for r in example["summary"] if r["session"] is None}
        check(totals["candidate", 1500] == (5, 2, 1), "Swing scoring regression")
        event = json.loads(run("node", "bin/events.mjs", "bench/events/sample/reference.csv",
                               "bench/events/sample/detections.csv", "--tolerance", "2000"))
        check(event["tp"] == 1 and event["contested"] == [6], "Event scoring regression")
        review = json.loads(run("node", "bin/margins.mjs", "examples/trigger.csv",
                                "examples/camera.csv", "--tolerance", "2", "--jitter", "0.1",
                                "--rank", "2"))
        check(review["certified"] == [True, False, True] and review["rows"][1][3] == "0" and
              review["scenario"] and review["witness"], "Uncertainty regression")
        report = run("node", "bin/pairscope.mjs", "examples/rgb.csv", "examples/depth.csv",
                     "--format", "json")
        run("node", "qa/verify.mjs", "--strict", "-", data=report)


def main():
    site = DIST / "site"
    public = {*PAGES, KIT}
    check(site.resolve() == site, "The public output directory must not be a link")
    site.mkdir(exist_ok=True)
    check(all(p.name in public and p.is_file() and not p.is_symlink() for p in site.iterdir()),
          "Unexpected previous output in dist/site; use a clean build directory")
    with tempfile.TemporaryDirectory(dir=DIST) as temp:
        stage = Path(temp)
        with ZipFile(stage / KIT, "w") as kit:
            for name, data in payload():
                # Fixed member metadata keeps local paths, permissions and times out of the ZIP.
                member = ZipInfo(name)
                member.create_system = 3
                member.external_attr = 0o100644 << 16
                kit.writestr(member, data, compress_type=ZIP_DEFLATED, compresslevel=9)
                if name in PAGES:
                    (stage / name).write_bytes(data)
        smoke_test(stage / KIT)
        for name in (KIT, "PairScope.html", "review.html", "index.html"):
            (stage / name).replace(site / name)
    check({p.name for p in site.iterdir()} == public, "Unexpected Pages payload")
    print(f"Offline kit verified, {len(FILES) + len(PAGES)} files. Staged {', '.join(sorted(public))}.")


if __name__ == "__main__":
    main()
