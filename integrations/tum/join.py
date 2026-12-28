"""Export corresponding rows from two TUM pose files without retiming either file."""
import argparse
import csv
import json
import math
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[2]
MAX_BYTES = 16 * 1024 * 1024
NUMBER = re.compile(r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?")


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def nanos(text, places, signed=False):
    """Convert decimal seconds or milliseconds to integer ns without rounding."""
    m = re.fullmatch(r"([+-]?)([0-9]{1,19})(?:\.([0-9]+))?", text)
    require(m and (signed or m[1] != "-"), "Expected decimal time")
    tail = m[3] or ""
    require(not tail[places:].strip("0"), "Sub-nanosecond precision")
    n = int(m[2] + tail[:places].ljust(places, "0"))
    return -n if m[1] == "-" else n


def read(path, side):
    require(path.is_file() and path.stat().st_size <= MAX_BYTES, f"{side}: expected a file up to 16 MiB")
    poses = []
    with path.open(encoding="utf-8-sig") as f:
        for line, raw in enumerate(f, 1):
            text = raw.rstrip("\n")
            if not text.strip() or text.lstrip().startswith("#"):
                continue
            fields = text.split()
            try:
                require(len(fields) == 8, "Column count")
                t = nanos(fields[0], 9)
                require(0 <= t <= 9 * 10**18 and (not poses or t >= poses[-1][1]), "Timestamp order")
                require(all(NUMBER.fullmatch(v) and math.isfinite(float(v)) for v in fields[1:]), "Pose")
            except ValueError:
                raise ValueError(f"{side} line {line}: expected sorted decimal seconds and 7 finite values") from None
            poses.append((line, t, text))
            require(len(poses) <= 50_000, f"{side}: too many poses")
    require(poses, f"{side}: no poses")
    return poses


def match(args, a, b):
    params = dict(tolerance_ns=str(nanos(args.tolerance, 6)), jitter_ns=str(nanos(args.jitter, 6)),
                  offset_ns=str(nanos(args.offset, 6, signed=True)))
    with TemporaryDirectory(prefix="PairScope TUM ") as tmp:
        files = [Path(tmp) / name for name in ("a.csv", "b.csv")]
        for path, poses in zip(files, (a, b)):
            path.write_bytes("".join(f"{t}\n" for _, t, _ in poses).encode("ascii"))
        process = subprocess.run(["node", "bin/margins.mjs", *files, "--unit", "ns",
                                  "--tolerance", args.tolerance, "--jitter", args.jitter,
                                  "--offset=" + args.offset], cwd=ROOT, capture_output=True, timeout=120)
    require(process.returncode == 0, "Scoring failed. Check build, timing limits and candidate budget.")
    r = json.loads(process.stdout)
    require(r["version"] == "margins-1.0" and r["unit"] == "ns" and r["left_count"] == len(a)
            and r["right_count"] == len(b) and all(r[k] == v for k, v in params.items()), "Report settings")
    return r, params


def export(args):
    require(not args.out.exists() and not args.out.is_symlink(), "Choose a new output directory")
    cut = None if args.min_margin is None else nanos(args.min_margin, 6)
    a, b = read(args.left, "A"), read(args.right, "B")
    r, params = match(args, a, b)
    kept, manifest = [], []
    prev_a = prev_b = 0
    reports = zip(r["rows"], r["guard"], r["certified"], r["decided"], strict=True)
    for rank, ((x, y, delta, gap), guard, fixed, decided) in enumerate(reports, 1):
        require(prev_a < x <= len(a) and prev_b < y <= len(b), "Invalid pair order")
        prev_a, prev_b = x, y
        la, ta, text_a = a[x - 1]
        lb, tb, text_b = b[y - 1]
        require(gap is None or (isinstance(gap, str) and gap.isascii() and gap.isdigit()), "Invalid margin")
        require(tb + int(params["offset_ns"]) - ta == int(delta) and
                abs(int(delta)) <= int(params["tolerance_ns"]), "Inconsistent time difference")
        require(type(fixed) is bool and type(decided) is bool and fixed == (guard == "fixed")
                and (not fixed or decided), "Inconsistent certificate")
        include = (fixed or not args.certified) and (cut is None or gap is None or int(gap) > cut)
        if include:
            kept.append((text_a, text_b))
        manifest.append([rank, la, lb, len(kept) if include else "", delta, gap, guard, fixed, decided])
    summary = dict(engine=r["version"], **params, certified_only=args.certified,
                   min_margin_exclusive_ns=None if cut is None else str(cut),
                   left_count=len(a), right_count=len(b), matched=len(manifest),
                   certified=sum(r["certified"]), unresolved=r["decided"].count(False),
                   exported=len(kept), omitted=len(manifest) - len(kept))
    # Validate everything before reserving the directory. Never reuse an existing export.
    args.out.mkdir()
    for col, name in enumerate(("left.txt", "right.txt")):
        with (args.out / name).open("x", encoding="utf-8", newline="\n") as dest:
            dest.writelines(row[col] + "\n" for row in kept)
    with (args.out / "pairs.csv").open("x", encoding="utf-8", newline="") as dest:
        writer = csv.writer(dest)
        writer.writerow(["rank", "a_line", "b_line", "output_line", "delta_ns", "margin_ns",
                         "guard", "certified", "decided"])
        writer.writerows(manifest)
    with (args.out / "summary.json").open("x", encoding="utf-8") as dest:
        json.dump(summary, dest, indent=2)
        dest.write("\n")
    return summary


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("left", type=Path)
    parser.add_argument("right", type=Path)
    parser.add_argument("--out", type=Path, required=True, help="New directory under an existing parent")
    parser.add_argument("--tolerance", required=True, help="Inclusive time window in ms")
    parser.add_argument("--offset", default="0", help="B shift for scoring only, in ms")
    parser.add_argument("--jitter", default="0", help="Relative delay uncertainty in ms")
    parser.add_argument("--certified", action="store_true", help="Keep certified matches only")
    parser.add_argument("--min-margin", help="Keep margins strictly above this many ms or irreplaceable")
    args = parser.parse_args()
    try:
        result = export(args)
    except (OSError, UnicodeError, subprocess.TimeoutExpired):
        parser.error("Check UTF-8 inputs, Node.js, time limit and output permissions. Ignore incomplete exports.")
    except ValueError as exc:
        parser.error(str(exc))
    print(f"Exported {result['exported']} of {result['matched']} pairs. Compare by output row only.")


if __name__ == "__main__":
    main()
