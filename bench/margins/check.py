"""Check replacement margins with edge deletion and replay a controlled identity test."""
import argparse
from bisect import bisect_left, bisect_right
from decimal import Decimal
import hashlib
import json
from pathlib import Path
import random
import subprocess
from tempfile import TemporaryDirectory

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
SOURCE = json.loads((HERE.parent / "field/results.json").read_bytes())
MS = 1_000_000
WINDOW = 20
LIMIT = WINDOW * MS
JITTER = MS // 2
CUTS = (0, 1, 2, 5, 10)
SEEDS = (11, 23, 37, 53, 71)


def require(ok, why):
    if not ok:
        raise ValueError(why)


def read(folder, name, download):
    path = folder / (name + ".txt")
    if download and not path.exists():
        from urllib.request import Request, urlopen

        url = f"https://api.github.com/repos/MichaelGrupp/evo/contents/test/data/{path.name}?ref={SOURCE['evo']}"
        with urlopen(Request(url, headers={"Accept": "application/vnd.github.raw+json"}), timeout=60) as r:
            data = r.read(1_500_000)
        require(hashlib.sha256(data).hexdigest() == SOURCE["sha256"][name], f"Bad download: {name}")
        with path.open("xb") as f:
            f.write(data)
    data = path.read_bytes()
    require(hashlib.sha256(data).hexdigest() == SOURCE["sha256"][name], f"Bad input: {name}")
    times = [int(Decimal(s.split()[0]) * 10**9) for s in data.decode("ascii").splitlines()
             if s.strip() and not s.lstrip().startswith("#")]
    require(times and times == sorted(times), f"Timestamp order in {name}")
    return times


def components(a, b, radius=LIMIT):
    # Intervals are half open in column indices. Disjoint components cannot
    # share rows or columns and all edges of the next lie strictly southeast.
    start = left = right = -1
    for i, t in enumerate(a):
        lo, hi = bisect_left(b, t - radius), bisect_right(b, t + radius)
        if lo == hi:
            continue
        if lo >= right:
            if start >= 0:
                yield start, stop, left, right
            start, left = i, lo
        right, stop = hi, i + 1
    if start >= 0:
        yield start, stop, left, right


def optimum(a, b, block, banned=None):
    # Small full prefix matrix for this component. Compare (count, -cost).
    start, stop, left, right = block
    prev = [(0, 0)] * (1 + right - left)
    for i in range(start, stop):
        cur = [(0, 0)]
        for k, j in enumerate(range(left, right), 1):
            best = max(prev[k], cur[-1])
            d = abs(a[i] - b[j])
            if d <= LIMIT and (i, j) != banned:
                n, cost = prev[k - 1]
                best = max(best, (n + 1, cost - d))
            cur.append(best)
        prev = cur
    return prev[-1]


def verify(a, b, rows):
    pairs = []
    for x, y, delta, gap in rows:
        i, j = x - 1, y - 1
        require(0 <= i < len(a) and 0 <= j < len(b), "Source row out of range")
        require(not pairs or (i > pairs[-1][0] and j > pairs[-1][1]), "Non-increasing matching")
        require(str(b[j] - a[i]) == delta and abs(int(delta)) <= LIMIT, "Signed residual")
        pairs.append((i, j, abs(int(delta)), None if gap is None else int(gap)))
    checked = 0
    for block in components(a, b):
        base = optimum(a, b, block)
        group = pairs[checked:checked + base[0]]
        require((len(group), -sum(row[2] for row in group)) == base, "Count or cost")
        for i, j, _, gap in group:
            require(block[0] <= i < block[1] and block[2] <= j < block[3], "Wrong component")
            count, cost = optimum(a, b, block, (i, j))
            expected = base[1] - cost if count == base[0] else None
            require(expected == gap, f"Margin at lines {i+1}, {j+1}: expected {expected}, got {gap}")
        checked += len(group)
    require(checked == len(rows), "Unchecked rows")
    return pairs


def robust_by_enumeration(a, b):
    # Exact interval oracle, for small blocks only. An ordered path P can
    # be optimal in some realization iff it wins with all P edges at their
    # lowest cost, all other edges at their highest (possibly infeasible).
    # Shared edges cancel. Include shorter paths because capacity can vary.
    forced = set()
    for start, stop, left, right in components(a, b, LIMIT + JITTER):
        bounds = {}
        paths = [frozenset()]
        for i in range(start, stop):
            old = paths.copy()
            for j in range(left, right):
                d = abs(a[i] - b[j])
                if d <= LIMIT + JITTER:
                    bounds[i, j] = max(0, d - JITTER), d + JITTER
                    paths.extend(q | {(i, j)} for q in old if all(col < j for _, col in q))
                    require(len(paths) <= 1000, "Oracle block unexpectedly large")
        common = set(bounds)
        for p in paths:
            def beats(q):
                if len(q) < len(p):
                    return False
                extra = [bounds[e][1] for e in q - p]
                if any(v > LIMIT for v in extra):
                    return False
                return len(q) > len(p) or sum(extra) < sum(bounds[e][0] for e in p - q)

            if not any(beats(q) for q in paths):
                common.intersection_update(p)
        forced.update(common)
    return forced


def robust_for_field(a, b):
    # Data-specific exact shortcut. For each active A, its minimum possible
    # upper cost guarantees a match. Its full set of possible nearest B has
    # lower cost <= this bound. Verify that these sets never cross or overlap.
    last = -1
    forced = set()
    for i, t in enumerate(a):
        span = range(bisect_left(b, t - LIMIT - JITTER), bisect_right(b, t + LIMIT + JITTER))
        if not span:
            continue
        upper = min(abs(t - b[j]) + JITTER for j in span)
        possible = [j for j in span if abs(t - b[j]) - JITTER <= upper]
        require(upper <= LIMIT and min(possible) > last, "Field row shortcut invalid")
        if len(possible) == 1:
            forced.add((i, possible[0]))
        last = max(possible)
    return forced


def run(a, b, field=False):
    with TemporaryDirectory(prefix="PairScope margins ") as tmp:
        files = [Path(tmp) / name for name in ("a.csv", "b.csv")]
        for path, times in zip(files, (a, b)):
            path.write_bytes("".join(f"{t}\n" for t in times).encode("ascii"))
        output = subprocess.check_output(["node", "bin/margins.mjs", *files,
                                          "--unit", "ns", "--tolerance", str(WINDOW),
                                          "--jitter", "0.5"], cwd=ROOT, timeout=60)
    report = json.loads(output)
    require((report["version"], report["unit"], report["tolerance_ns"], report["offset_ns"],
             report["jitter_ns"]) == ("margins-1.0", "ns", str(LIMIT), "0", str(JITTER)), "CLI settings")
    pairs = verify(a, b, report["rows"])
    require(int(report["total_ns"]) == sum(d for _, _, d, _ in pairs), "Total cost")
    exact = robust_for_field(a, b) if field else robust_by_enumeration(a, b)
    flags = report["certified"]
    require(len(flags) == len(pairs) and all(type(f) is bool for f in flags), "Certificate shape")
    decided = report["decided"]
    require(len(decided) == len(pairs) and all(type(d) is bool for d in decided), "Decision shape")
    require([g == "fixed" for g in report["guard"]] == flags, "Guard status")
    chosen = {(i, j) for i, j, _, _ in pairs}
    certified = {(i, j) for f, (i, j, _, _) in zip(flags, pairs) if f}
    resolved = {(i, j) for d, (i, j, _, _) in zip(decided, pairs) if d}
    require(certified <= exact <= chosen, "False certificate or inconsistent nominal path")
    require(certified == exact & resolved, "Exact status is inconsistent")
    return pairs, flags, len(exact), decided.count(False)


def simulate(base, seed, amplitude, extra):
    # Consume the same five draws per event plus its echo delay for every
    # noise model. Only timestamps, never latent IDs, reach the solver.
    rng = random.Random(seed)
    left, right = [], []
    for event, t in enumerate(base):
        da, db = (amplitude * rng.randrange(-MS, MS + 1) for _ in range(2))
        keep_a, keep_b = (rng.randrange(100) >= 5 for _ in range(2))
        echo, lag = rng.randrange(100) < 10, rng.randrange(2 * MS, 10 * MS + 1)
        if keep_a:
            left.append((t + da, event))
        if keep_b:
            right.append((t + db, event))
            if extra and echo:
                right.append((t + db + lag, None))
    return sorted(left), sorted(right, key=lambda p: p[0])


def local_gap(t, others, chosen, cost):
    # Reassign a single endpoint, ignoring occupancy and order. Negative
    # values mean a locally better alternative exists. Empty set ranks first.
    nearby = range(bisect_left(others, t - LIMIT), bisect_right(others, t + LIMIT))
    return min((abs(others[j] - t) - cost for j in nearby if j != chosen), default=float("inf"))


def trial(left, right):
    a, labels_a = zip(*left)
    b, labels_b = zip(*right)
    pairs, flags, exact, unknown = run(a, b)
    wrong = [labels_a[i] != labels_b[j] for i, j, _, _ in pairs]
    first = [local_gap(a[i], b, j, d) for i, j, d, _ in pairs]
    second = [local_gap(b[j], a, i, d) for i, j, d, _ in pairs]
    scores = {"residual": [-d for _, _, d, _ in pairs],
              "local_a": first, "local_both": [min(x, y) for x, y in zip(first, second)]}
    orders = {name: sorted(range(len(pairs)), key=values.__getitem__, reverse=True)
              for name, values in scores.items()}
    out = dict(shared=len(set(labels_a) & set(labels_b)), pairs=len(pairs), errors=sum(wrong),
               exact_robust=exact, certified=sum(flags), unknown=unknown,
               certified_id_errors=sum(f and w for f, w in zip(flags, wrong)))
    for cut in CUTS:
        keep = [k for k, (*_, gap) in enumerate(pairs) if gap is None or gap > cut * MS]
        out[f"keep_{cut}"] = len(keep)
        out[f"errors_{cut}"] = sum(wrong[k] for k in keep)
        for name, order in orders.items():
            out[f"{name}_errors_{cut}"] = sum(wrong[k] for k in order[:len(keep)])
    return out


def aggregate(trials):
    return {k: sum(t[k] for t in trials) for k in trials[0]}


def experiment(folder, download):
    a = read(folder, "freiburg1_xyz-rgbdslam", download)
    b = read(folder, "freiburg1_xyz-groundtruth", download)
    base = read(folder, "fr2_desk_ORB", download)
    pairs, flags, exact, unknown = run(a, b, field=True)
    require((137, 826, 4997000, 6000) in pairs and b[827] - a[137] == 5003000,
            "A138 and its two B alternatives")
    gaps = [g for *_, g in pairs if g is not None]
    field = dict(pairs=len(pairs), irreplaceable=len(pairs) - len(gaps),
                 exact_robust=exact, certified=sum(flags), unknown=unknown,
                 cost_ns=sum(r[2] for r in pairs), equal=sum(g == 0 for g in gaps),
                 positive_le_ms={str(c): sum(0 < g <= c * MS for g in gaps) for c in CUTS[1:]})
    synthetic = {}
    for name, amplitude, extra in [("jitter", 8, False), ("echo", 8, True), ("stress", 14, True)]:
        synthetic[name] = aggregate([trial(*simulate(base, s, amplitude, extra)) for s in SEEDS])
    synthetic["shift"] = trial([(t, i) for i, t in enumerate(base)],
                               [(t + 33 * MS, i) for i, t in enumerate(base)])
    return dict(evo=SOURCE["evo"], tolerance_ms=WINDOW, jitter_ns=JITTER, seeds=list(SEEDS),
                fr1_xyz=field, simulated_on_fr2_desk_ORB=synthetic)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="External cache used by bench/field")
    parser.add_argument("--download", action="store_true", help="Retrieve missing evo files")
    parser.add_argument("--json", action="store_true", help="Print results instead of comparing snapshot")
    args = parser.parse_args()
    folder = args.directory.resolve()
    require(not folder.is_relative_to(ROOT), "Use a cache outside the checkout")
    if args.download:
        folder.mkdir(exist_ok=True, parents=True)
    result = experiment(folder, args.download)
    if args.json:
        print(json.dumps(result, indent=2))
        return
    require(result == json.loads((HERE / "results.json").read_bytes()), "Snapshot mismatch. Inspect with --json")
    print("fr1_xyz", result["fr1_xyz"])
    checked = result["fr1_xyz"]["pairs"]
    print("model    budget    retain   errors  local A  bilateral  residual    recovered/shared")
    for name, r in result["simulated_on_fr2_desk_ORB"].items():
        checked += r["pairs"]
        print(f"{name}: {r['certified']} certified of {r['exact_robust']} robust, "
              f"{r['certified_id_errors']} ID errors among certified")
        for cut in CUTS:
            n, e = r[f"keep_{cut}"], r[f"errors_{cut}"]
            print(f"{name:9} {cut:2} ms   {n:6}   {e:6}  {r[f'local_a_errors_{cut}']:7}"
                  f"   {r[f'local_both_errors_{cut}']:8}  {r[f'residual_errors_{cut}']:8}"
                  f"        {n - e:5}/{r['shared']}")
    print(f"{checked:,} replacement margins checked by deletion and re-optimization.")


if __name__ == "__main__":
    main()
