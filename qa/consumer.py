"""Smoke-test the zip from moon package in a separate two-module workspace."""
import difflib
import re
import subprocess
import tempfile
import zipfile
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
PACKAGE = """import {
  "Creamy-Cakey/pairscope" @sync,
}

pkgtype(kind: "executable")
"""

# This program is a downstream client. No PairScope source is linked from
# the checkout. Payload names belong to the application, not the library.
CLIENT = r'''///|
fn main {
  let rgb = ["c0.png", "c1.png", "c2.png", "c3.png"]
  let depth = ["d0.png", "d1.png", "d2.png", "d3.png"]
  let epoch = 1700000000000000000L
  let ms = 1000000L
  try {
    let streams = @sync.Series::from_ns(
      [epoch, epoch + 10L * ms, epoch + 20L * ms, epoch + 30L * ms],
      [epoch + 2L * ms, epoch + 11L * ms, epoch + 13L * ms, epoch + 23L * ms],
    )
    // Correct the depth clock by -2 ms and accept residuals up to 1 ms.
    let result = streams.align(ms, -2L * ms)
    println("action,rank,rgb,depth,delta_ns,choices")
    for rank, pair in result.pairs {
      let n = result.stability.choices[rank]
      if n == 1 {
        let a = rgb[pair.a]
        let b = depth[pair.b]
        println("keep,\{rank+1},\{a},\{b},\{pair.residual},1")
      } else {
        // Candidate identities can vary on both sides. Queue this rank.
        println("review,\{rank+1},,,,\{n}")
      }
    }
  } catch {
    @sync.Invalid(reason) => println(reason)
  }
}
'''
EXPECTED = """action,rank,rgb,depth,delta_ns,choices
keep,1,c0.png,d0.png,0,1
review,2,,,,2
keep,3,c2.png,d3.png,1000000,1
"""


def main():
    manifest = (ROOT / "moon.mod").read_text(encoding="utf-8")
    version = re.search(r'^version\s*=\s*"([^"]+)"', manifest, re.M)[1]
    archive = ROOT / "_build" / "publish" / f"Creamy-Cakey-pairscope-{version}.zip"
    if not archive.is_file():
        raise SystemExit(f"Missing {archive.name}. Run moon package first.")

    with tempfile.TemporaryDirectory(prefix="pairscope-consumer-") as tmp:
        work = Path(tmp)
        with zipfile.ZipFile(archive) as package:
            if package.read("moon.mod").decode("utf-8").splitlines() != manifest.splitlines():
                raise SystemExit("The packaged manifest changed. Run moon package again.")
            package.extractall(work / "pairscope")
        client = work / "consumer"
        client.mkdir()
        (client / "moon.mod").write_text(
            'name = "example/rgbd_join"\nversion = "0.1.0"\n\n'
            f'import {{\n  "Creamy-Cakey/pairscope@{version}",\n}}\n',
            encoding="utf-8",
        )
        (client / "moon.pkg").write_text(PACKAGE, encoding="utf-8")
        (client / "main.mbt").write_text(CLIENT, encoding="utf-8")
        subprocess.run(
            ["moon", "work", "init", "pairscope", "consumer"], cwd=work, check=True,
        )
        result = subprocess.run(
            ["moon", "run", "--frozen", "--deny-warn", "--target", "wasm-gc", "consumer"],
            cwd=work, check=True, stdout=subprocess.PIPE, encoding="utf-8",
        )
        if result.stdout != EXPECTED:
            raise SystemExit("".join(difflib.unified_diff(
                EXPECTED.splitlines(True), result.stdout.splitlines(True), "expected", "actual"
            )))
    print(f"{archive.name} passed the isolated MoonBit consumer check.")
    print(result.stdout, end="")


if __name__ == "__main__":
    main()
