"""Replay two independent trajectory pairs through the built PairScope CLI."""
import argparse
import hashlib
import json
import subprocess
from bisect import bisect_left, bisect_right
from decimal import Decimal
from pathlib import Path

import pandas as pd
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import maximum_bipartite_matching, min_weight_full_bipartite_matching

ROOT = Path(__file__).resolve().parents[2]
COMMIT = "d50976ebc62cbcc8c962b1137ac02fb7e903b914"
SOURCES = {
    "freiburg1_xyz-rgbdslam": "bbcd66c6e19e6037ee550c66d307c9a008ed29ef8bd9baa6bbda119a1a51a3ee",
    "freiburg1_xyz-groundtruth": "aac0319a6ef4e1cdf61e779d2152b95aa7e9f7b1749d6d18717b43ddabffede2",
    "fr2_desk_ORB": "9601009dd5124a841ce58f5d9681f28cdaadde651db02e2e9151e335f4aa5ef4",
    "fr2_desk_groundtruth": "0d8e0119a4e9592b886c5ca954472c3270c01814dd2059fbe196d5c24c8f3d17",
}
CASES = [
    ("fr1_xyz", "freiburg1_xyz-rgbdslam", "freiburg1_xyz-groundtruth"),
    ("fr2_desk", "fr2_desk_ORB", "fr2_desk_groundtruth"),
]
WINDOWS = (1, 2, 5, 10, 20, 30, 50, 100)
MS = 1_000_000


def require(condition, message):
    if not condition:
        raise ValueError(message)


def prepare(folder, name, download):
    original = folder / (name + ".txt")
    if download and not original.exists():
        from urllib.request import Request, urlopen

        url = f"https://api.github.com/repos/MichaelGrupp/evo/contents/test/data/{name}.txt?ref={COMMIT}"
        with urlopen(Request(url, headers={"Accept": "application/vnd.github.raw+json"}), timeout=60) as r:
            data = r.read(1_500_000)
        require(hashlib.sha256(data).hexdigest() == SOURCES[name], f"Bad download: {url}")
        with original.open("xb") as f:
            f.write(data)
    data = original.read_bytes()
    require(hashlib.sha256(data).hexdigest() == SOURCES[name], f"SHA-256 mismatch: {original}")
    fields = [line.split()[0] for line in data.decode("ascii").splitlines()
              if line.strip() and not line.lstrip().startswith("#")]
    ns = [int(Decimal(t) * 10**9) for t in fields]
    require(ns == sorted(ns), f"Out of order: {original}")
    # Keep the original decimal seconds. The CLI handles conversion independently.
    csv = folder / (name + ".csv")
    encoded = ("\n".join(fields) + "\n").encode("ascii")
    if not csv.exists():
        with csv.open("xb") as f:
            f.write(encoded)
    require(csv.read_bytes() == encoded, f"Unexpected contents: {csv}")
    return csv, ns


def asof(a, b, limit):
    merged = pd.merge_asof(
        pd.DataFrame({"ns": a}), pd.DataFrame({"ns": b, "j": range(len(b))}),
        on="ns", direction="nearest", tolerance=limit, allow_exact_matches=True,
    )
    return [(i, int(j)) for i, j in merged["j"].dropna().items()]


def assign(n, m, edges, limit):
    # Each row gets its own dummy column. The penalty outweighs every real
    # edge cost combined. Add 1 to keep zero-distance edges in the sparse graph.
    penalty = n * (limit + 1) + 1
    require(n * penalty < 2**53, "Assignment outside exact integer range")
    costs = [d + 1 for d, i, j in edges] + [penalty] * n
    rows = [i for d, i, j in edges] + list(range(n))
    cols = [j for d, i, j in edges] + list(range(m, m + n))
    matrix = csr_matrix((costs, (rows, cols)), shape=(n, m + n))
    ii, jj = min_weight_full_bipartite_matching(matrix)
    return [(int(i), int(j)) for i, j in zip(ii, jj) if j < m]


def capacity(n, m, edges, limit):
    rows = [i for d, i, j in edges if d <= limit]
    cols = [j for d, i, j in edges if d <= limit]
    graph = csr_matrix(([1] * len(rows), (rows, cols)), shape=(n, m))
    matching = maximum_bipartite_matching(graph, perm_type="column")
    return int((matching >= 0).sum())


def compare(left, right, window, mode="full"):
    path_a, a = left
    path_b, b = right
    cmd = ["node", "bin/pairscope.mjs", str(path_a), str(path_b), "--unit", "s",
           "--tolerance", str(window), "--offset", "0", "--format", "json"]
    if mode != "full":
        cmd.append("--exact" if mode == "exact" else "--auto-summary")
    raw = subprocess.check_output(cmd, cwd=ROOT)
    report = json.loads(raw)
    verifier = (["qa/verify-summary.mjs", "-", str(path_a), str(path_b), "--unit", "s"]
                if mode == "summary" else ["qa/verify.mjs", "--strict", "-"])
    subprocess.run(["node", *verifier], cwd=ROOT, input=raw, check=True, stdout=subprocess.PIPE)
    limit = window * MS
    n, m = len(a), len(b)
    edges = [(abs(t - b[j]), i, j) for i, t in enumerate(a)
             for j in range(bisect_left(b, t - limit), bisect_right(b, t + limit))]
    require(report["edges"] == len(edges), "Candidate count")
    require(report.get("mode", "full") == mode, "Report mode")
    require((report["tolerance"], report["offset"]) == (window, 0), "Window")
    if mode != "exact":
        count = report["count"] if mode == "summary" else report["optimal"]["count"]
        tight = int(report["tight_ns"])
        require(0 < tight <= limit and capacity(n, m, edges, tight) == count, "Tight capacity")
        below = capacity(n, m, edges, tight - 1)
        require(below < count, "Tightness at 1 ns")
        if mode == "summary":
            require(capacity(n, m, edges, limit) == count, "Summary capacity")
            require(sum(d <= tight for d, i, j in edges) == report["tight_edges"], "Tight candidates")
            require(below == report["below_count"], "Summary below threshold")
            return dict(ms=window, mode=mode, edges=len(edges), optimal=count,
                        tight_ns=tight, tight_edges=report["tight_edges"], below=below)
    for key, times in (("left", a), ("right", b)):
        require([int(p["ns"]) for p in report[key]] == times, key + " timestamps")

    def total(pairs):
        return sum(abs(a[i] - b[j]) for i, j in pairs)

    def checked(key):
        info = report[key]
        pairs = [(i, j) for i, j, delta in info["pairs"]]
        distinct = len({j for i, j in pairs})
        require(len({i for i, j in pairs}) == len(pairs) == info["count"], key + " count")
        require(distinct == info["distinct"] and len(pairs) - distinct == info["reused"], key + " reuse")
        require(key == "nearest" or distinct == len(pairs), key + " uniqueness")
        require(total(pairs) == int(info["total_ns"]), key + " cost")
        for i, j, delta in info["pairs"]:
            require(0 <= i < n and 0 <= j < m and abs(b[j] - a[i]) <= limit, key + " bounds")
            require(round(delta * MS) == b[j] - a[i], key + " signed residual")
        return pairs

    reference = assign(n, m, edges, limit)
    pairs = checked("optimal")
    require(all(i < u and j < v for (i, j), (u, v) in zip(pairs, pairs[1:])), "Order")
    require((len(pairs), total(pairs)) == (len(reference), total(reference)), "SciPy assignment")
    if mode == "full" and window == 50 and path_a.stem == "freiburg1_xyz-rgbdslam":
        # Keep the four-row diagnosis in README tied to the original evidence.
        for key, expected in [("nearest", [1018, 1018, 1019, 1019]),
                              ("greedy", [1018, 1017, None, 1019]),
                              ("optimal", [1017, 1018, 1019, 1020])]:
            by_a = {i + 1: j + 1 for i, j in checked(key)}
            require([by_a.get(i) for i in range(193, 197)] == expected, key + " conflict")
        require([j + 1 for d, i, j in edges if i == 194] == [1019], "A195 has one choice")
    alternative = [(i, j) for i, j, delta in report["stability"]["alternative"]]
    ambiguous = len(pairs) - report["stability"]["forced_count"]
    require(bool(alternative) == (ambiguous > 0), "Alternative present")
    if alternative:
        require(all(i < u and j < v for (i, j), (u, v) in zip(alternative, alternative[1:])), "Alt order")
        require(all(0 <= i < n and 0 <= j < m and abs(b[j] - a[i]) <= limit
                    for i, j in alternative), "Alt bounds")
        require(alternative != pairs and len(alternative) == len(pairs)
                and total(alternative) == total(pairs), "Equal objective")
    if mode == "exact":
        require(report["examined"] <= 500_000 < len(edges), "Expected pruning under limit")
        return dict(ms=window, mode=mode, edges=len(edges), examined=report["examined"],
                    optimal=len(pairs), optimal_ns=total(pairs), ambiguous=ambiguous)

    nearest = asof(a, b, limit)
    require(nearest == checked("nearest"), "pandas.merge_asof rows")
    greedy, used_a, used_b = [], set(), set()
    for d, i, j in sorted(edges):
        if i not in used_a and j not in used_b:
            greedy.append((i, j))
            used_a.add(i)
            used_b.add(j)
    require(sorted(greedy) == checked("greedy"), "Greedy rows")
    return dict(ms=window, edges=len(edges), asof=len(nearest), distinct=len({j for i, j in nearest}),
                greedy=len(greedy), optimal=len(pairs), asof_ns=total(nearest), greedy_ns=total(greedy),
                optimal_ns=total(pairs), ambiguous=ambiguous, tight_ns=tight, below=below)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="External cache for the four trajectory files")
    parser.add_argument("--download", action="store_true", help="Fetch missing files from evo on GitHub")
    parser.add_argument("--json", action="store_true", help="Include costs, candidate counts and thresholds")
    args = parser.parse_args()
    folder = args.directory.resolve()
    require(not folder.is_relative_to(ROOT), "Choose a data directory outside the PairScope repository")
    require((ROOT / "web/engine.js").exists(), "Build PairScope first: node tools/build.mjs")
    folder.mkdir(parents=True, exist_ok=True)
    results = []
    for name, a, b in CASES:
        left, right = (prepare(folder, s, args.download) for s in (a, b))
        for window in WINDOWS:
            try:
                results.append(dict(case=name, left=len(left[1]), right=len(right[1]),
                                    **compare(left, right, window)))
            except Exception as exc:
                raise RuntimeError(f"{name}, {window} ms: {exc}") from exc
        if name == "fr2_desk":
            stress = [compare(left, right, 410, "exact"), compare(left, right, 500, "summary")]
    result = dict(evo=COMMIT, sha256=SOURCES, results=results, fr2_desk_stress=stress)
    if args.json:
        print(json.dumps(result, indent=2))
        return
    require(result == json.loads(Path(__file__).with_name("results.json").read_bytes()),
            "Results differ from results.json, run with --json to inspect")
    print("case      ms  asof  unique  greedy  optimal  tight(ms)  below")
    for r in results:
        print(f"{r['case']:<8} {r['ms']:3} {r['asof']:5} {r['distinct']:7} {r['greedy']:7}"
              f" {r['optimal']:8} {r['tight_ns']/MS:10.6f} {r['below']:6}")
    for row in stress:
        print("fr2_desk stress:", row)


if __name__ == "__main__":
    main()
