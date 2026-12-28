"""Compare two swing detectors on independently observed event times. No FIT or video IO."""
import argparse
from bisect import bisect_left
from collections import defaultdict
import json
from pathlib import Path
import subprocess
import sys

HERE = Path(__file__).resolve().parent
ENGINE = HERE.parents[1] / "bin" / "events.mjs"
MODELS = ("baseline", "candidate")
STREAMS = ("reference", *MODELS)


def require(ok, message):
    if not ok:
        raise ValueError(message)


def unique_keys(items):
    obj = dict(items)
    require(len(obj) == len(items), "Duplicate JSON key")
    return obj


def clock(t):
    return type(t) is int and 0 <= t <= 9_000_000_000_000


def segments(data):
    """Validate once. Return isolated spans and excluded counts, including empty streams."""
    require(isinstance(data, dict) and set(data) == {"sessions", "tolerances_ms"},
            "Expected sessions and tolerances_ms")
    tolerances = data["tolerances_ms"]
    require(isinstance(tolerances, list) and tolerances and
            all(clock(t) and t <= 86_400_000 for t in tolerances) and
            len(tolerances) == len(set(tolerances)), "Expected distinct integer tolerances in ms")
    require(isinstance(data["sessions"], list) and data["sessions"], "No sessions")
    seen, spans, excluded = set(), [], []
    for session in data["sessions"]:
        require(isinstance(session, dict) and set(session) == {"id", "observed_ms", "classes"},
                "Each session needs id, observed_ms and classes")
        name, windows, labels = session["id"], session["observed_ms"], session["classes"]
        require(isinstance(name, str) and name.strip() and name.isprintable() and name not in seen,
                "Expected distinct printable session IDs")
        seen.add(name)
        require(isinstance(windows, list) and windows, "No observed intervals")
        last = 0
        for pair in windows:
            require(isinstance(pair, list) and len(pair) == 2 and all(map(clock, pair)) and
                    last <= pair[0] < pair[1], "Expected sorted, disjoint [start, end) intervals")
            last = pair[1]
        require(isinstance(labels, dict) and labels, "No event classes")
        for label, events in labels.items():
            require(label.strip() and label.isprintable() and isinstance(events, dict) and
                    set(events) == set(STREAMS), "Each class needs reference, baseline and candidate arrays")
            for seq in events.values():
                require(isinstance(seq, list) and all(map(clock, seq)) and seq == sorted(seq),
                        "Use nondecreasing integer milliseconds on a shared nonnegative clock")
            left = {k: len(events[k]) for k in STREAMS}
            for i, (start, end) in enumerate(windows, 1):
                text = {}
                for k, seq in events.items():
                    lo, hi = bisect_left(seq, start), bisect_left(seq, end)
                    left[k] -= hi - lo
                    text[k] = "\n".join(map(str, seq[lo:hi]))
                spans.append((name, label, i, text))
            excluded.append(dict(session=name, label=label, **left))
    return spans, excluded


def aggregate(scores):
    tp, fp, fn = (sum(r[k] for r in scores) for k in ("tp", "fp", "fn"))
    delays = [int(p[2]) for r in scores for p in r["pairs"]]
    require(len(delays) == tp, "Unexpected number of matched delays")

    def quantile(values, percent):
        return sorted(values)[(percent * tp - 1) // 100] // 1_000_000 if tp else None

    return dict(tp=tp, fp=fp, fn=fn,
                contested_fp=sum(len(r["contested"]) for r in scores),
                ambiguous=tp - sum(r["forced_count"] for r in scores),
                precision=tp / (tp + fp) if tp + fp else None,
                recall=tp / (tp + fn) if tp + fn else None,
                f1=2 * tp / (2 * tp + fp + fn) if 2 * tp + fp + fn else None,
                p50_signed_ms=quantile(delays, 50),
                p95_absolute_ms=quantile(map(abs, delays), 95))


def evaluate(data):
    spans, excluded = segments(data)
    trials, rows = [], []
    for tol in data["tolerances_ms"]:
        for model in MODELS:
            for name, label, index, text in spans:
                trials.append(dict(tolerance_ms=tol, model=model, session=name, label=label, span=index))
                rows.append(json.dumps(dict(reference=text["reference"], detections=text[model],
                                            unit="ms", tolerance=str(tol), offset="0")))
    result = subprocess.run(["node", str(ENGINE), "--batch"], input="\n".join(rows) + "\n",
                            encoding="utf-8", stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    require(result.returncode == 0, result.stderr.strip() or "PairScope batch failed")
    reports = [json.loads(line) for line in result.stdout.splitlines()]
    require(len(reports) == len(trials), "Incomplete batch")
    groups = defaultdict(list)
    for trial, report in zip(trials, reports):
        tol, model, session = trial["tolerance_ms"], trial["model"], trial["session"]
        require(report["version"] == "events-1.0" and report["distance_unit"] == "ns" and
                int(report["tolerance"]) == tol * 1_000_000, "Unexpected engine response")
        trial["score"] = report
        groups[tol, model, session].append(report)
        groups[tol, model, None].append(report)
    summary = [dict(tolerance_ms=t, model=m, session=s, **aggregate(scores))
               for (t, m, s), scores in groups.items()]
    return dict(excluded=excluded, summary=summary, trials=trials)


def display(report):
    print("tol_ms  model      session       TP   FP   FN  contested  ambiguous   prec    rec     F1  p50_ms  abs95_ms")
    for row in sorted(report["summary"], key=lambda r: (r["tolerance_ms"], r["session"] is None,
                                                       r["session"] or "", r["model"])):
        values = [row[k] for k in ("precision", "recall", "f1")]
        rates = " ".join(f"{v:6.3f}" if v is not None else "     -" for v in values)
        p50, p95 = (row[k] if row[k] is not None else "-" for k in ("p50_signed_ms", "p95_absolute_ms"))
        print(f"{row['tolerance_ms']:6}  {row['model']:9}  {row['session'] or '[all]':11} "
              f"{row['tp']:4} {row['fp']:4} {row['fn']:4} {row['contested_fp']:10} {row['ambiguous']:10} "
              f"{rates} {p50:7} {p95:9}")
    print("Excluded outside observation, once per input stream:")
    for row in report["excluded"]:
        print(row["session"], row["label"], *(f"{k}={row[k]}" for k in STREAMS))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", nargs="?", type=Path, default=HERE / "demo.json")
    parser.add_argument("--json", action="store_true", help="Include per-class, per-span diagnostics")
    args = parser.parse_args()
    try:
        result = evaluate(json.loads(args.input.read_text(encoding="utf-8-sig"), object_pairs_hook=unique_keys))
    except (ValueError, OSError) as exc:
        sys.exit("swings: " + str(exc))
    if args.json:
        print(json.dumps(result, indent=2))
    else:
        display(result)


if __name__ == "__main__":
    main()
