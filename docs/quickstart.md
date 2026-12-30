# PairScope · which pairs are actually determined?

PairScope is a MoonBit library for aligning two sorted timestamp streams with a known clock offset. It maximizes the number of disjoint, order-preserving pairs, then minimizes the sum of absolute time differences. It also checks whether the selected rows are forced across all optima. It cannot infer physical synchronization or clock drift.

The examples below use the **0.5.0 source tree**. From a fresh clone, run `moon run cmd/example --target wasm-gc` with the [MoonBit toolchain](https://www.moonbitlang.com/download) (tested with moonc 1.0.0-rc3). Compare the [expected output](../cmd/example/expected.txt).

For the [published 0.1.0 package](https://mooncakes.io/docs/Creamy-Cakey/pairscope), run `moon update` followed by `moon run examples/registry.mbtx --target wasm-gc`. The [standalone script](../examples/registry.mbtx) checks that ordered assignment avoids frame reuse and that the smallest tolerance for both matches is 3000000 ns. The advanced diagnostics below require the source tree or offline kit.

## How much does the next best match cost?

Open [Review matches](https://creamy-cakey.github.io/pairscope/review.html#en). In the synthetic cascade, excluding the second pair changes four matches but costs only 0.1 ms in total. Try reducing relative uncertainty from 0.05 to 0.01 ms. Seven of nine pairs now survive every allowed perturbation, up from three.

```sh
node tools/build.mjs
node bin/margins.mjs examples/trigger.csv examples/camera.csv --tolerance 2 --jitter 0.1 --rank 2
node bin/margins.mjs examples/trigger.csv examples/camera.csv --tolerance 2 --jitter 0.1 --format accepted
```

Skip the build in the extracted offline kit. Each JSON row contains two one-based source lines, a signed residual and the minimum cost increase when banning that pair at fixed cardinality. Costs and delays are integer nanosecond strings. A null margin means losing one match is unavoidable. The optional witness is the full cheapest replacement path.

For each edge allow independent delay changes of ±J ms at fixed row order, including eligibility changes. The `certified` flags guarantee membership in every optimum under this model. A decided rejection has a counterexample. For positive J and the requested rank, lower absolute delays on the scenario's named pairs by J, floored at zero, and raise all other absolute delays in the given block by J. Reapply the window. A false `decided` flag means unresolved. Exporting accepted rows excludes both variable and unresolved pairs. A wrong clock can still give stable but incorrect physical associations.

[Method](margins.md) · [TUM trajectory export](../integrations/tum/README.md) · [Performance](../bench/replacement/README.md)

Try [event scoring](https://creamy-cakey.github.io/pairscope/#swing) or [download the offline kit](https://creamy-cakey.github.io/pairscope/PairScope-kit.zip). Open `index.html` from the extracted folder. For [multi-session swing evaluation](../integrations/swings/README.md), run `python3 integrations/swings/score.py` there with Python 3.9+ and Node.js 20+. The [event guide](events.md) explains scoring, batching, and the difference between an empty recording and missing data.

## Try an ambiguous trigger

With triggers at 0, 10 and 20 ms and frames at 0, 9, 11 and 20 ms, a 1 ms tolerance permits two equally good choices for the middle trigger. Both alignments have three pairs and a total error of 1 ms.

```sh
moon test --target js,wasm-gc,wasm
moon run cmd/example --target wasm-gc
node tools/build.mjs
node bin/pairscope.mjs examples/trigger.csv examples/camera.csv --tolerance 1 --exact --format json | node qa/verify.mjs --strict -
```

Use the MoonBit toolchain and Node 20+. No npm packages are required. Run `node tools/offline.mjs` for the offline Chinese-language workbench, then open `dist/PairScope.html` and choose example 05.

## Use the library

Import `"Creamy-Cakey/pairscope" @align` in your package. Within a function handling `@align.AuditError`, pass nondecreasing arrays of integer nanoseconds. Here the input unit is nanoseconds, including the tolerance and the offset added to stream B.

```moonbit
let streams = @align.Series::from_ns([0L, 10L, 20L], [0L, 9L, 11L, 20L])
let result = streams.align(1L, 0L)
for rank, pair in result.pairs {
  if result.stability.choices[rank] == 1 {
    println("keep A[\{pair.a}] with B[\{pair.b}]")
  } else {
    println("review rank \{rank + 1}")
  }
}
```

The library returns zero-based indices. Repeated timestamps retain their row identities. `choices[r]` counts distinct index pairs that occur at rank r in some optimal alignment. The choices at different ranks can constrain one another. A nonempty `alternative` gives one complete second optimum.

To test the packaged API from an independent client, run `moon package --frozen` and `python3 qa/consumer.py`. See the [client code](../qa/consumer.py), [API reference](../pkg.generated.mbti) and [executable example](../cmd/example/main.mbt).

## Choose the right level of detail

| Goal | MoonBit API | CLI behavior |
|---|---|---|
| Compare independent nearest, error-first greedy and ordered matching | `compare` | Default, up to 500,000 candidate edges |
| Preserve the requested tolerance and skip the baselines | `align` | `--exact` budgets edges **after** rank pruning |
| Recover count and the tightest tolerance even if dense | `summary` | `--auto-summary` switches to aggregate output above the full-report limit |
| Check count and minimum total error independently | Read the report on another machine | `node qa/verify.mjs --strict report.json` |

In the CLI use `--unit ns|us|ms|s` for timestamps. CLI offsets and tolerances always use decimal milliseconds. Each stream may contain up to 50,000 records. With `--fail-on-ambiguity`, the CLI exits 1 for multiple optima and 2 if the requested check cannot run.

## Evidence

On the two independently stored trajectories for the [fr2_desk sequence](../bench/field/README.md), nearest lookup at ±50 ms found 2,295 matches but used only 2,251 distinct reference rows. Greedy kept 2,275 pairs. Ordered assignment kept 2,281 at a higher total time error. At ±10 ms all three kept 2,174. The [replication script](../bench/field/check.py) checks pandas and SciPy against the CLI and a [fixed snapshot](../bench/field/results.json).

For dense cases, start with the earliest and latest maximum chains. Each edge at rank r must lie between their r-th edges in both coordinates. The resulting per-row bounds can reduce 2.5 billion candidate edges to 50,000 when two streams are fully aligned. The worst case remains quadratic. A band above 500,000 edges returns an explicit error. Run `node bench/exact.mjs` for both the successes and the rejection case.
