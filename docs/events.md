# Event scoring in PairScope 0.4

[Try the swing test](https://creamy-cakey.github.io/pairscope/#swing) · [P-wave picks](https://creamy-cakey.github.io/pairscope/#quake) · [Sample indices](https://creamy-cakey.github.io/pairscope/#ticks) · [Offline kit](https://creamy-cakey.github.io/pairscope/PairScope-kit.zip)

## Decide what one hit means

Use one pair of lists per **recording, class, sensor and contiguous observed interval**. Align clocks first. Segment on observation gaps even when the gap is shorter than your tolerance. Exclude intervals without reference coverage. An empty list means observation was active with zero events. Missing files or unknown coverage must be handled separately.

Choose the window based on the application before comparing detectors. A pair is eligible when `abs(B + offset − A) ≤ tolerance`. PairScope keeps the most pairs with strictly increasing row indices on both sides. Among such solutions it minimizes total absolute delay. Two equal timestamps on separate rows are distinct events.

For example, use a synthetic ±1,500 ms window with references 4,000 and 6,400 ms and detections 5,400 and 7,600 ms. The nearest pair uses 6,400 and 5,400. That would strand 4,000. Assigning 5,400 to 4,000 lets 7,600 match 6,400 too. Adding a third reference at 13,000 with detections at 11,900 and 14,100 gives three hits and one extra detection. The last match can change without changing the objective. A timestamp alone cannot identify the true swing.

## Run the same engine offline

Unzip the kit and open `index.html`. For the commands below use Node.js 20+. In a source checkout first run `node tools/build.mjs` with MoonBit installed. The Python [multi-session example](../integrations/swings/README.md) also accepts a custom trial file.

```sh
node bin/events.mjs bench/events/sample/reference.csv bench/events/sample/detections.csv --unit ms --tolerance 2000 --format text
python3 integrations/swings/score.py
```

The [seismic sample](../bench/events/README.md) gives one hit, one contested extra and no missed event. Tighten the window to 500 ms and both detections fall outside the window.

For multiple isolated trials save these lines as `trials.jsonl` and run `node bin/events.mjs --batch < trials.jsonl` in a POSIX shell. The output has one JSON object per line, in input order. On exit code 2 discard the entire batch, including earlier results.

```jsonl
{"reference":"4000\n6400\n13000","detections":"5400\n7600\n11900\n14100","unit":"ms","tolerance":"1500"}
{"reference":"10\n50\n90","detections":"10\n51\n90","unit":"tick","tolerance":"1"}
{"reference":"","detections":"12","unit":"ms","tolerance":"50","offset":"-1"}
```

All fields are strings. Use nonnegative sorted UTF-8 timestamps, one per line or in column one. For clock units `ns`, `us`, `ms` (default) and `s`, supply tolerance and offset in milliseconds. With `tick`, use integers throughout. Offset defaults to zero. Each input stream permits 50,000 events and 16 MiB of text. If more than 500,000 eligible edges remain after rank pruning the tool stops without a score. Split by independent recordings or reconsider the window explicitly.

## Interpret the JSON

| Field | Meaning |
|---|---|
| `tp`, `fp`, `fn` | Number of pairs, unpaired detections and unpaired references. Sum counts before computing micro averages. |
| `precision`, `recall`, `f1` | TP divided by detections, TP divided by references, and twice TP divided by the sum of the list sizes. Zero denominators yield JSON `null`. |
| `pairs` | Each tuple contains the one-based source lines A and B, signed residual B + offset − A as a string, and the number of possible pairs at that rank across all optima. |
| `forced_count` | Number of ranks with exactly one possible pair. A tie may change which row is left unmatched. |
| `missed`, `contested`, `outside` | Missed A lines, unmatched B lines with at least one eligible A, and B lines without any eligible A. Both kinds of unmatched B count as FP. A contested row is only a possible duplicate. |
| `p50_signed`, `p95_absolute` | Nearest-rank quantiles for the selected matching. Both are null when there are no hits. Time deltas, tolerance and offset are strings in the reported `distance_unit`, either nanoseconds or ticks. |

For MoonBit call `@pairscope.evaluate_events(reference, detections, tolerance, offset)` with two `Array[Int64]` values and two `Int64` values in nanoseconds or consistent integer ticks. The typed API uses zero-based array indices. See [executable examples](../events_test.mbt).

The site processes inputs in memory. Exports include row numbers and timing differences. Keep sensitive reports local. The [public feedback form](https://github.com/Creamy-Cakey/pairscope/issues/new?template=field-test.yml) only needs a description of the outcome.
