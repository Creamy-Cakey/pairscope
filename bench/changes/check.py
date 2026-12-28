"""Pairwise change-point annotation agreement. This is not TCPDBench scoring."""
import argparse
import hashlib
import itertools
import json
import subprocess
import urllib.request
from fractions import Fraction
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
COMMIT = "86aa8ebb8bd459f16a86205cdd6ea49d3c24c7ab"
URL = f"https://raw.githubusercontent.com/alan-turing-institute/TCPD/{COMMIT}/annotations.json"
DIGEST = "532bedc29837086a024cf680213afaa832ecdf3d6b1763ae9ad89181fd85227d"
WINDOWS = [0, 1, 5, 10]


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def load(path):
    if path is None:
        with urllib.request.urlopen(URL, timeout=45) as response:
            raw = response.read(1024 * 1024)
    else:
        raw = path.read_bytes()
    require(hashlib.sha256(raw).hexdigest() == DIGEST, "Annotation hash mismatch")
    records = json.loads(raw)
    require(len(records) == 42 and all(len(v) == 5 for v in records.values()), "TCPD shape")
    require({k for k in records if k.startswith("quality_control_")} ==
            {f"quality_control_{i}" for i in range(1, 6)}, "Control series")
    for group in records.values():
        for xs in group.values():
            require(all(type(i) is int and i >= 0 for i in xs) and xs == sorted(xs), "Tick order")
    return records


def grid(a, b, window):
    """Every prefix rectangle, no pruning. Lexicographically minimize (-K, L1)."""
    d = [[(0, 0)] * (len(b) + 1) for _ in range(len(a) + 1)]
    for i, left in enumerate(a, 1):
        for j, right in enumerate(b, 1):
            best = min(d[i-1][j], d[i][j-1])
            delta = abs(right - left)
            if delta <= window:
                n, cost = d[i-1][j-1]
                best = min(best, (n - 1, cost + delta))
            d[i][j] = best
    return d


def oracle(a, b, window):
    pre = grid(a, b, window)
    rev = grid(a[::-1], b[::-1], window)
    negative_count, cost = pre[-1][-1]
    # A forced cell divides the remaining rows into two disjoint rectangles.
    # Count cells at each rank that can reach both global objectives.
    choices = [0] * -negative_count
    for i, left in enumerate(a):
        for j, right in enumerate(b):
            delta = abs(right - left)
            u, x = pre[i][j]
            v, y = rev[len(a)-1-i][len(b)-1-j]
            if delta <= window and (u + v - 1, x + y + delta) == (negative_count, cost):
                choices[-u] += 1
    return -negative_count, cost, choices


def request(a, b, window):
    return json.dumps(dict(reference="\n".join(map(str, a)), detections="\n".join(map(str, b)),
                           unit="tick", tolerance=str(window), offset="0"))


def verify(r, a, b, window, expected):
    k, cost, choices = expected
    n, m = len(a), len(b)
    require((r["version"], r["distance_unit"], r["tolerance"], r["offset"]) ==
            ("events-1.0", "tick", str(window), "0"), "Parameters")
    require((r["reference"], r["detections"], r["tp"], r["fp"], r["fn"]) ==
            (n, m, k, m-k, n-k), "Cardinality")
    f1 = Fraction(2*k, n+m) if n+m else None
    require(r["f1"] == (float(f1) if f1 is not None else None), "F1 or empty-trial rule")
    require(r["precision"] == (k/m if m else None) and r["recall"] == (k/n if n else None),
            "Precision or recall")
    require(len(r["pairs"]) == k and r["forced_count"] == choices.count(1), "Stability")
    prev_i = prev_j = total = 0
    for rank, (i, j, residual, options) in enumerate(r["pairs"]):
        require(prev_i < i <= n and prev_j < j <= m, "Non-increasing or invalid line numbers")
        delta = b[j-1] - a[i-1]
        require(str(delta) == residual and abs(delta) <= window, "Tick residual")
        require(options == choices[rank], "Choice count")
        total += abs(delta)
        prev_i, prev_j = i, j
    require(total == cost, "Minimum total absolute error")
    return f1


def summary(window, rows):
    valid = [f for k, cost, choices, f in rows if f is not None]
    return dict(tolerance_ticks=window, comparisons=len(rows), both_empty=len(rows)-len(valid),
                defined=len(valid), mean_pair_f1=round(float(sum(valid)/len(valid)), 6),
                matched=sum(k for k, _, _, _ in rows), total_abs_ticks=sum(c for _, c, _, _ in rows),
                ambiguous_trials=sum(1 for _, _, choices, _ in rows if any(n > 1 for n in choices)))


def replay(records):
    trials = []
    for name, group in sorted(records.items()):
        for (i, a), (j, b) in itertools.combinations(sorted(group.items(), key=lambda kv: int(kv[0])), 2):
            for w in WINDOWS:
                trials.append((name, i, j, a, b, w))
    data = "".join(request(x, y, w) + "\n" for _, _, _, a, b, w in trials for x, y in [(a,b), (b,a)])
    raw = subprocess.check_output(["node", "bin/events.mjs", "--batch"], input=data.encode(),
                                  cwd=ROOT, timeout=90)
    lines = raw.splitlines()
    require(len(lines) == 2 * len(trials) == 3360, "Batch length")
    sets = {g: {w: [] for w in WINDOWS} for g in ("all", "real", "controls")}
    examples = 0
    for t, (name, i, j, a, b, w) in enumerate(trials):
        try:
            expected = oracle(a, b, w)
            direct, inverse = map(json.loads, lines[2*t:2*t+2])
            f1 = verify(direct, a, b, w, expected)
            # Reversing axes preserves both objectives and rank counts. A tied
            # optimum need not choose the same witness in reverse.
            require(f1 == verify(inverse, b, a, w, expected), "Asymmetric F1")
            if (name, i, j, w) == ("usd_isk", "8", "13", 5):
                require(expected == (1, 3, [2]) and f1 == Fraction(2, 3), "README ambiguity")
                examples += 1
            if (name, i, j) == ("lga_passengers", "6", "8"):
                require(f1 == (Fraction(2, 3) if w == 0 else 1), "README tolerance")
                examples += 1
            group = "controls" if name.startswith("quality_control_") else "real"
            for key in ("all", group):
                sets[key][w].append((*expected, f1))
        except Exception as err:
            raise RuntimeError(f"{name} annotators {i}/{j}, tolerance={w}") from err
    require(examples == 5, "README cases missing")
    return dict(tcpd=COMMIT, sha256=DIGEST, series=len(records), annotators_per_series=5,
                ordered_requests=len(lines),
                groups={name: [summary(w, group[w]) for w in WINDOWS] for name, group in sets.items()})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--download", action="store_true", help="read the pinned annotation file into memory")
    source.add_argument("--annotations", type=Path, help="use an offline copy of the same JSON")
    parser.add_argument("--json", action="store_true", help="print aggregate results instead of checking snapshot")
    args = parser.parse_args()
    result = replay(load(args.annotations))
    if args.json:
        print(json.dumps(result, indent=2))
        return
    require(result == json.loads((HERE / "results.json").read_bytes()), "Unexpected result, inspect --json")
    print("group       ticks   pairs   both-empty   mean F1   matched   ambiguous")
    for name, rows in result["groups"].items():
        for row in rows:
            print(f"{name:<12}{row['tolerance_ticks']:5} {row['comparisons']:7} {row['both_empty']:12}"
                  f" {row['mean_pair_f1']:9.6f} {row['matched']:9} {row['ambiguous_trials']:11}")
    print("3,360 checked reports, including the reversed order for each trial.")


if __name__ == "__main__":
    main()
