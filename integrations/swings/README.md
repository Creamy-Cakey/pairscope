# Scoring swing detections across interrupted sessions

Compare two sets of **already timestamped** predictions against the same independent reference events. This standalone example uses the evaluation problem described in [Garmin Driving Range Lite issue 5](https://github.com/mccurrymitchell3/garmin-driving-range-lite/issues/5) as a use case. It is an independent demonstration. No project affiliation, adoption, device testing or measured detector performance is implied.

## Run offline

From the **extracted toolkit root** containing `bin/events.mjs`, `bin/input.mjs` and `web/engine.js`, run:

```sh
python3 integrations/swings/score.py
```

Requires Python 3.9+ (standard library only) and Node.js 20+. Use `python` on Windows if needed. The toolkit includes the compiled engine. For a source checkout, first run `node tools/build.mjs` with the MoonBit SDK installed.

```sh
python3 integrations/swings/score.py my-session.json --json
python3 -B integrations/swings/test_score.py -v
```

The Python driver partitions the inputs, calls the MoonBit engine through one `node bin/events.mjs --batch` process, then aggregates the results. A failed batch produces no partial scorecard.

## What to look for

The bundled [fixture](demo.json) is entirely synthetic. Its 20 trials cover two models, two tolerances and five independent combinations of session, observed span and event class. The two tolerances illustrate sensitivity and are not recommended operating thresholds.

| All sessions, micro average | Tolerance | TP | FP | FN | Precision | Recall | F1 |
|---|---:|---:|---:|---:|---:|---:|---:|
| Baseline | 500 ms | 0 | 4 | 6 | 0 | 0 | 0 |
| Candidate | 500 ms | 2 | 5 | 4 | 0.286 | 0.333 | 0.308 |
| Baseline | 1,500 ms | 2 | 2 | 4 | 0.500 | 0.333 | 0.400 |
| Candidate | 1,500 ms | 5 | 2 | 1 | 0.714 | 0.833 | 0.769 |

* **One prediction needed by two labels.** In range-A, the candidate detects 5400, 7600, 11900 and 14100 ms. Taking the closest pair first assigns 5400 to the 6400 ms label, leaving 4000 without a detection. Within ±1500 ms, 4000 → 5400 and 6400 → 7600 preserve both.
* **One label between two predictions.** The 13000 ms label can use either 11900 or 14100. Whichever loses is a contested FP. A time match alone cannot prove why it occurred. The two solutions agree on the counts and total absolute error. Their signed delays can differ.
* **No visibility.** In range-B, 8250 ms lies outside the reviewed intervals and is excluded. A label at 7999 and a prediction at 8500 are just 501 ms apart but on opposite sides of a gap. Scoring each interval separately prevents an invalid match. The baseline has no practice detections, so the observed practice label is a miss.

## Score your own table

Copy [demo.json](demo.json) outside the repository. Each session has a distinct printable ID, a list of non-overlapping observed windows and a dictionary of classes. Under each class provide all three arrays, even when one is empty. For instance:

```json
{
  "tolerances_ms": [100, 250],
  "sessions": [{
    "id": "s1",
    "observed_ms": [[0, 8000], [9000, 18000]],
    "classes": {
      "drive": {"reference": [4200, 15100], "baseline": [], "candidate": [4310, 15200]}
    }
  }]
}
```

- All timestamps use nonnegative whole milliseconds on a shared clock. Align video and device times **before** scoring. Define the same reference instant for both models. Sort each array in nondecreasing order. Equal timestamps retain their separate event identities.
- List observed windows in chronological order as half-open intervals `[start, end)`. Adjacent intervals create a deliberate boundary. Exclude unreviewed, uncertain or paused stretches from these windows. Excluded labels and predictions are reported once per input stream.
- Class labels must be comparable on both sides. If a detector only predicts generic swings, group eligible labels and predictions into one class before evaluation. Do not copy a detection into multiple classes. Empty arrays mean the stream was reviewed and no event was present. Missing keys fail validation.
- Use independent labels, set tolerances before scoring held-out sessions and split by session or subject. Keep personal data and raw activity files private. Reports contain the supplied identifiers and local event indices. Use pseudonymous names and review the report before sharing.

## Read the output

The engine maximizes one-to-one ordered matches within the inclusive window, then minimizes total absolute delay. Every match contributes one TP. Unmatched detections and labels are FP and FN respectively. Contested detections already count as FP. Ambiguous ranks are matched positions with multiple equally optimal assignments.

Session and overall scores pool raw counts across isolated trials, then compute precision, recall and F1. Undefined ratios and missing delays appear as `-` or JSON `null`. Timing summaries use the chosen optimal assignment and pooled nearest-rank quantiles. Signed p50 uses detection minus reference, positive for late detection. Absolute p95 measures timing error magnitude.

`--json` includes per-trial engine results. Session IDs and class names identify each trial. `span` is the one-based index in `observed_ms`. The engine's `pairs` entries contain one-based reference and detection positions **within that span and class**, a signed delay string in nanoseconds and the number of admissible choices at that rank. The aggregate fields ending in `_ms` are milliseconds.

This example handles the scoring step only. It does not read FIT files or video, reproduce watch firmware, estimate drift, certify duplicate swings or tune a detector.
