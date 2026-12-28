"""Replay published Biga P-arrival samples through the real PairScope CLI."""
import argparse
import csv
import hashlib
import json
import subprocess
from collections import defaultdict
from datetime import datetime
from decimal import Decimal
from pathlib import Path
from typing import NamedTuple

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
DOI = "10.5281/zenodo.11283627"
FILES = {
    "hand_P_picks_sample.csv": "e07241e3939a7fd6e0d9d85abaccce7030311dbf1683695766b8af01996667ac",
    "arpick_P_picks_sample.csv": "dbfd12b27b97930e9427da94ff7be46c1a68395ad6e0d5dcec70f5ce8147bf2a",
    "phasenet_picks_sample.csv": "f4f480144e49e12b78b6ea3b29281f5ddc3f3d12a28be9191caa9e0241d8665c",
}
MS = 1_000_000


def check(ok, message):
    if not ok:
        raise ValueError(message)


class Pick(NamedTuple):
    ns: int
    line: int
    event: str
    channel: str
    score: Decimal | None


def load(folder, name, download):
    path = folder / name
    if download and not path.exists():
        from urllib.request import urlopen
        url = f"https://zenodo.org/records/11283627/files/{name}?download=1"
        with urlopen(url, timeout=60) as response:
            data = response.read(100_000)
        check(hashlib.sha256(data).hexdigest() == FILES[name], f"Bad download: {name}")
        with path.open("xb") as handle:
            handle.write(data)
    data = path.read_bytes()
    check(hashlib.sha256(data).hexdigest() == FILES[name], f"Changed source: {name}")
    picks = []
    records = csv.DictReader(data.decode("utf-8").splitlines())
    for row in records:
        if row["phase_type"] != "P":
            continue
        if "file_name" in row:
            event, channel = row["file_name"].rstrip("*").split("/")[-2:]
            _, station, _, band = row["station_id"].split(".")
            check(channel == station + "." + band, "Unexpected station label")
        else:
            event, channel = row["eq_long_name/station_id"].split("/")
        # Use the same naive calendar for all three files, independent of OS timezone.
        dt = datetime.fromisoformat(row["phase_time"]) - datetime(1970, 1, 1)
        ns = ((dt.days * 86400 + dt.seconds) * 10**6 + dt.microseconds) * 1000
        score = Decimal(row["phase_score"]) if "phase_score" in row else None
        picks.append(Pick(ns, records.line_num, event, channel, score))
    return sorted(picks)


def cli(a, b, window):
    args = ["node", "bin/events.mjs", str(a), str(b), "--unit", "ms",
            "--tolerance", str(window), "--format", "json"]
    return json.loads(subprocess.check_output(args, cwd=ROOT, timeout=30))


def sample_test():
    a, b = (HERE / "sample" / name for name in ("reference.csv", "detections.csv"))
    for path, expected in ((a, [(0, 15)]), (b, [(899, 31), (1709, 32)])):
        lines = path.read_text(encoding="utf-8").splitlines()
        check(DOI in lines[0] and "CC BY 4.0" in lines[1], "Sample attribution")
        rows = csv.DictReader(line for line in lines if not line.startswith("#"))
        check([(int(r["timestamp"]), int(r["source_row"])) for r in rows] == expected,
              "Source rows or excerpt changed")
    report = cli(a, b, 2000)
    check(report["pairs"] == [[5, 5, "899000000", 1]] and report["contested"] == [6],
          "GADA.BH duplicate credit")
    strict = cli(a, b, 500)
    check(strict["tp"] == 0 and strict["outside"] == [5, 6], "GADA.BH tighter tolerance")


def rates(tp, n, m):
    return dict(precision=tp / m if m else None, recall=tp / n if n else None,
                f1=2 * tp / (n + m) if n + m else None)


def batch(groups, window):
    def csv_text(picks):
        return "".join(f"{x.ns}\n" for x in picks)

    tasks = [dict(reference=csv_text(a), detections=csv_text(b), unit="ns",
                  tolerance=str(window), offset="0") for a, b in groups]
    encoded = "".join(json.dumps(task) + "\n" for task in tasks).encode("ascii")
    raw = subprocess.check_output(["node", "bin/events.mjs", "--batch"],
                                  cwd=ROOT, input=encoded, timeout=30)
    reports = [json.loads(line) for line in raw.splitlines()]
    check(len(groups) == len(reports), "Missing batch results")
    return reports


def compare(refs, detections, window, report):
    # Different reference algorithm: use source event IDs, which are NOT sent
    # to the CLI. Every station/channel has at most one label for each event.
    selected, outside, missed, contested = [], [], [], []
    candidates = defaultdict(list)
    for j, pick in enumerate(detections, 1):
        nearby = [x for x in refs if abs(pick.ns - x.ns) <= window * MS]
        if not nearby:
            outside.append(j)
            continue
        check(len(nearby) == 1 and nearby[0].event == pick.event, "Overlapping events")
        lag = pick.ns - nearby[0].ns
        candidates[pick.event].append((abs(lag), j, lag))
    for i, ref in enumerate(refs, 1):
        feasible = sorted(candidates[ref.event])
        if not feasible:
            missed.append(i)
            continue
        distance, j, lag = feasible[0]
        check(len(feasible) == 1 or feasible[1][0] > distance, "Tied optimum in fixture")
        selected.append([i, j, str(lag), 1])
        contested.extend(p[1] for p in feasible[1:])
    n, m, k = len(refs), len(detections), len(selected)
    expected = dict(tp=k, fp=m-k, fn=n-k, forced_count=k, pairs=selected, missed=missed,
                    outside=outside, contested=sorted(contested), **rates(k, n, m))
    for field, value in expected.items():
        check(report[field] == value, f"{refs[0].channel}, {window} ms: {field}")
    return k, len(contested), sum(abs(int(p[2])) for p in selected)


def evaluate(name, a, b, window):
    channels = sorted({x.channel for x in a})
    groups = [([x for x in a if x.channel == ch], [x for x in b if x.channel == ch])
              for ch in channels]
    scores = [compare(ref, det, window, rep)
              for (ref, det), rep in zip(groups, batch(groups, window))]
    tp, contested, total = map(sum, zip(*scores))
    return dict(picker=name, ms=window, detections=len(b), hits_before_exclusion=tp+contested,
                tp=tp, fp=len(b)-tp, fn=len(a)-tp, contested=contested, total_abs_ns=total,
                **{k: round(v, 6) for k, v in rates(tp, len(a), len(b)).items()})


def replay(folder, download):
    check(not folder.is_relative_to(ROOT), "Use a cache outside the source tree")
    folder.mkdir(parents=True, exist_ok=True)
    refs, ar, ph = (load(folder, name, download) for name in FILES)
    ids = {(x.event, x.channel) for x in refs}
    check(len(ids) == len(refs) == 130, "One manual P per event and channel required")
    check(all((x.event, x.channel) in ids for x in ar + ph), "Unexpected detection source")
    g = next(x for x in refs if x.line == 15)
    rows = [(x.line, x.ns-g.ns) for x in ph if (x.event, x.channel) == (g.event, g.channel)]
    check(g.channel == "GADA.BH" and rows == [(31, 899*MS), (32, 1709*MS)], "Excerpt changed")
    models = [("AR", ar), ("PhaseNet", ph)]
    table = [evaluate(name, refs, picks, t) for name, picks in models for t in (100, 500, 2000)]
    subset = [x for x in ph if x.score >= Decimal("0.5")]
    check(len({x.channel for x in refs} - {x.channel for x in subset}) == 8,
          "Empty detection groups changed")
    table.append(evaluate("PhaseNet score>=0.5", refs, subset, 500))
    # Deliberately incorrect grouping to demonstrate why station identity matters.
    pooled = batch([(refs, ph)], 500)[0]
    wrong = sum(refs[i - 1].channel != ph[j - 1].channel for i, j, _, _ in pooled["pairs"])
    control = {"pairs": pooled["tp"], "cross_channel": wrong}
    return dict(source=DOI, license="CC BY 4.0", author="Utku Unal", references=len(refs),
                channels=len({x.channel for x in refs}), events=len({x.event for x in refs}),
                results=table, invalid_pooled_phasenet_500ms=control)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", nargs="?", type=Path, help="External cache for the full replay")
    parser.add_argument("--download", action="store_true", help="Fetch missing source CSVs from Zenodo")
    parser.add_argument("--json", action="store_true", help="Print snapshot instead of comparing it")
    args = parser.parse_args()
    check((ROOT / "web/engine.js").exists(), "Run node tools/build.mjs first")
    sample_test()
    if not args.directory:
        if args.download or args.json:
            parser.error("Specify a cache directory outside the repository for the full replay")
        print("GADA.BH offline sample passed at 500 and 2000 ms.")
        return
    result = replay(args.directory.resolve(), args.download)
    if args.json:
        print(json.dumps(result, indent=2))
        return
    check(result == json.loads((HERE / "results.json").read_bytes()),
          "Results differ from results.json. Inspect with --json.")
    print("Picker                   ms   TP   FP   FN   Precision   Recall      F1")
    for row in result["results"]:
        print(f"{row['picker']:<21} {row['ms']:5} {row['tp']:4} {row['fp']:4} {row['fn']:4}"
              f" {row['precision']:11.4f} {row['recall']:8.4f} {row['f1']:7.4f}")
    print("Invalid pooled control:", result["invalid_pooled_phasenet_500ms"])


if __name__ == "__main__":
    main()
