"""Build an isolated PairScope + vision consumer. No network unless --download."""
import argparse
import hashlib
import json
import re
import subprocess
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
VISION = "ppyj663/moonbit-robot-vision-formats"
VERSION = "0.3.1"
SHA = "86b6271b704cff42ed3acebeae158d9b2e5149e23931931e7fcff8cbd65f1c2a"
URL = f"https://download.mooncakes.io/user/{VISION}/{VERSION}.zip"
BRIDGE = """import {
  "Creamy-Cakey/pairscope" @pair,
  "ppyj663/moonbit-robot-vision-formats" @vision,
}

pkgtype(kind: "foreign_library")
options(link: { "js": { "format": "cjs" } })
"""
NODE = """const fs = require('node:fs');
const input = JSON.parse(fs.readFileSync(0, 'utf8'));
process.stdout.write(require(process.argv[1]).run(...input));
"""


def require(ok, msg):
    if not ok:
        raise ValueError(msg)


def build(work, archive):
    manifest = (ROOT / "moon.mod").read_text(encoding="utf-8")
    version = re.search(r'^version\s*=\s*"([^"]+)"', manifest, re.M)[1]
    local = ROOT / "_build" / "publish" / f"Creamy-Cakey-pairscope-{version}.zip"
    require(local.is_file(), "Run moon package in the PairScope repository first")
    with zipfile.ZipFile(local) as package:
        require(package.read("moon.mod").decode().splitlines() == manifest.splitlines(),
                "Local manifest mismatch. Rebuild with moon package")
        package.extractall(work / "pairscope")

    if archive is None:
        archive = work / "vision.zip"
        with urllib.request.urlopen(URL, timeout=45) as response:
            archive.write_bytes(response.read(4 * 1024 * 1024))
    require(hashlib.sha256(archive.read_bytes()).hexdigest() == SHA, "Vision ZIP hash mismatch")
    with zipfile.ZipFile(archive) as package:
        package.extractall(work / "vision")
    client = work / "client"
    client.mkdir()
    (client / "moon.mod").write_text(
        'name = "example/rgbd"\nversion = "0.1.0"\nimport {\n'
        f'  "Creamy-Cakey/pairscope@{version}",\n  "{VISION}@{VERSION}",\n}}\n',
        encoding="utf-8")
    (client / "moon.pkg").write_text(BRIDGE, encoding="utf-8")
    (client / "main.mbt").write_bytes((HERE / "join.mbt").read_bytes())
    for flags in [["work", "init", "pairscope", "vision", "client"],
                  ["build", "--frozen", "--target", "js", "--release", "client"]]:
        step = subprocess.run(["moon", *flags], cwd=work, stdout=subprocess.PIPE,
                              stderr=subprocess.STDOUT, timeout=120)
        if step.returncode:
            raise ValueError(step.stdout.decode(errors="replace"))
        if b"Warning:" in step.stdout:
            print("Build completed with warnings. The vision package uses deprecated MoonBit syntax.",
                  file=sys.stderr)
    [entry] = (work / "_build").rglob("rgbd.js")
    return entry


def invoke(entry, a, b, tolerance):
    raw = subprocess.check_output(["node", "-e", NODE, str(entry)], cwd=entry.parent,
                                  input=json.dumps([a, b, tolerance]).encode(), timeout=45)
    return json.loads(raw)


def inputs(path, schema):
    # These two 0.3.1 parsers split on commas. Reject unsupported quoting,
    # extra fields or embedded delimiters before a path can be truncated.
    require(path.stat().st_size <= 2**20, f"{path}: exceeds the example's 1 MiB limit")
    text = path.read_text(encoding="utf-8-sig")
    rows = [s.strip() for s in text.splitlines() if s.strip() and not s.strip().startswith("#")]
    require(2 <= len(rows) <= 2001 and rows[0] == schema,
            f"{path}: expected header {schema} and 1 to 2000 samples")
    for i, row in enumerate(rows[1:], 1):
        fields = row.split(",")
        require('"' not in row and len(fields) == len(schema.split(","))
                and all(s and s == s.strip() for s in fields), f"{path}: unsupported row {i}")
        require(all(re.fullmatch(r"[0-9]{1,10}", x) for x in fields[:2])
                and int(fields[0]) <= 2147483647 and int(fields[1]) < 10**9,
                f"{path}: sec or nsec out of range on row {i}")
    return "\n".join(rows)


def run():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--vision", type=Path, help="local vision 0.3.1 ZIP from Mooncakes")
    source.add_argument("--download", action="store_true", help="fetch and check the vision ZIP")
    parser.add_argument("--images", type=Path)
    parser.add_argument("--depth", type=Path)
    parser.add_argument("--tolerance-ns", type=int, default=4000000)
    parser.add_argument("--out", type=Path, help="new directory for two aligned CSVs and report.json")
    args = parser.parse_args()
    require(bool(args.images) == bool(args.depth), "Specify --images and --depth together")
    require(0 <= args.tolerance_ns <= 2147483647, "Tolerance must be 0..2147483647 ns")
    require(not args.out or not args.out.exists(), "--out must be a new directory")
    a = inputs(args.images or HERE / "images.csv", "sec,nsec,frame_id,path")
    b = inputs(args.depth or HERE / "depth.csv",
               "sec,nsec,frame_id,width,height,encoding,unit,min_depth,max_depth")
    with tempfile.TemporaryDirectory(prefix="pairscope-vision-") as tmp:
        entry = build(Path(tmp), args.vision)
        r = invoke(entry, a, b, args.tolerance_ns)
        require("error" not in r, r.get("error"))
        if args.images is None and args.tolerance_ns == 4000000:
            require([x["depth_ns"] for x in r["vision_nearest"]] ==
                    [str(1700000000000000000 + x * 1000000) for x in (3, 3, 19, 44)],
                    "Unexpected vision synchronization result")
            require(r["vision_distinct_depth"] == 3 and r["keep"] == 3 and r["unmatched_images"] == 1,
                    "Unexpected sample counts")
            require([p["choices"] for p in r["pairscope"]] == [1, 1, 2, 1], "Wrong ambiguity")
            for src, selected, keep in [(a, "images_csv", (0, 1, 2, 4)),
                                        (b, "depth_csv", (0, 1, 2, 5))]:
                require(r[selected].splitlines() == [src.splitlines()[i] for i in keep],
                        "Payload mismatch")
            require(len(invoke(entry, a, b, 3999999)["pairscope"]) == 3, "1 ns boundary mismatch")
            require(invoke(entry, a, b, 0)["keep"] == 0, "Empty alignment mismatch")
            require("error" in invoke(entry, a, b.replace(",7000000,", ",3000000,"), 4000000),
                    "Duplicate-depth guard missing")
    images = r.pop("images_csv")
    depth = r.pop("depth_csv")
    r["tolerance_ns"] = args.tolerance_ns
    if args.out:
        args.out.mkdir()
        for name, data in (("images.csv", images), ("depth.csv", depth),
                           ("report.json", json.dumps(r, indent=2, ensure_ascii=False))):
            (args.out / name).write_bytes((data + "\n").encode())
    print(f"vision: {len(r['vision_nearest'])} hits, {r['vision_distinct_depth']} distinct depth rows")
    print(f"PairScope: {len(r['pairscope'])} ordered, {r['keep']} keep, "
          f"{len(r['pairscope'])-r['keep']} review, {r['unmatched_images']} unmatched images")
    print("Vision CSV round trip passed.")


if __name__ == "__main__":
    try:
        run()
    except (OSError, ValueError, zipfile.BadZipFile, subprocess.SubprocessError) as err:
        raise SystemExit(str(err))
