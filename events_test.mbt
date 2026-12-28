///|
test "event denominators distinguish silence from missed events" {
  let empty = @pairscope.evaluate_events([], [], 0L, 0L)
  assert_eq(empty.tp, 0)
  assert_eq(empty.precision, None)
  assert_eq(empty.recall, None)
  assert_eq(empty.f1, None)
  assert_eq(empty.p50_signed, None)
  assert_eq(empty.p95_absolute, None)
  let missing = @pairscope.evaluate_events([0L, 1L], [], 0L, 0L)
  assert_eq(missing.precision, None)
  assert_eq(missing.recall, Some(0.0))
  assert_eq(missing.f1, Some(0.0))
  assert_eq(missing.missed, [0, 1])
  let extra = @pairscope.evaluate_events([], [0L, 1L], 0L, 0L)
  assert_eq(extra.precision, Some(0.0))
  assert_eq(extra.recall, None)
  assert_eq(extra.f1, Some(0.0))
  assert_eq(extra.outside, [0, 1])
  assert_true(extra.contested.is_empty())
  let json = @pairscope.score_events("timestamp\n# none", "", "ms", "0", "0")
  for key in ["precision", "recall", "f1", "p50_signed", "p95_absolute"] {
    assert_true(json.contains("\"" + key + "\":null"))
  }
}

///|
test "event false positives distinguish window conflicts from isolated detections" {
  let s = @pairscope.evaluate_events(
    [10L, 20L, 30L],
    [0L, 9L, 10L, 19L, 40L],
    1L,
    0L,
  )
  assert_eq(s.tp, 2)
  assert_eq(s.fp, 3)
  assert_eq(s.missed, [2])
  assert_eq(s.contested, [1])
  assert_eq(s.outside, [0, 4])
  assert_eq(s.precision, Some(2.0 / 5.0))
  assert_eq(s.recall, Some(2.0 / 3.0))
  assert_eq(s.f1, Some(0.5))
  assert_eq(s.p50_signed, Some(-1L))
  assert_eq(s.p95_absolute, Some(1L))
}

///|
test "event nearest-rank p50 and p95 keep the signed median and absolute tail separate" {
  let left = Array::makei(20, i => (i + 1).to_int64() * 100L)
  let right = Array::makei(20, i => left[i] + i.to_int64() - 8L)
  // Corrected delays range from -10 to 9. The tenth signed delay is
  // -1 and the nineteenth absolute delay is 9, excluding the 10-unit tail.
  let s = @pairscope.evaluate_events(left, right, 10L, -2L)
  assert_eq(s.tp, 20)
  assert_eq(s.p50_signed, Some(-1L))
  assert_eq(s.p95_absolute, Some(9L))
  assert_eq(s.f1, Some(1.0))
  let single = @pairscope.evaluate_events([2L], [0L], 0L, 2L)
  assert_eq(single.p50_signed, Some(0L))
  assert_eq(single.p95_absolute, Some(0L))
}

///|
test "event ties include repeated rows and keep distinct identities" {
  let s = @pairscope.evaluate_events([3L, 8L], [2L, 4L, 8L, 8L], 1L, 0L)
  assert_eq(s.tp, 2)
  assert_eq(s.fp, 2)
  assert_eq(s.alignment.stability.choices, [2, 2])
  assert_eq(s.alignment.stability.forced_count, 0)
  assert_eq(s.contested.length(), 2)
  assert_true(s.outside.is_empty())
  assert_eq(s.f1, Some(2.0 / 3.0))
}

///|
test "event tick reports preserve source lines and remove raw payloads" {
  let text = @pairscope.score_events(
    "time,label\n# note\n10,privateA\n\n20\n30", "0\n9,privateB\n10\n# end\n19\n40",
    "tick", "1", "0",
  )
  for
    part in [
      "\"distance_unit\":\"tick\"", "\"pairs\":[[3,3,\"0\",1],[5,5,\"-1\",1]]", "\"missed\":[6]",
      "\"contested\":[2]", "\"outside\":[1,6]", "\"p50_signed\":\"-1\"", "\"p95_absolute\":\"1\"",
      "\"f1\":0.5",
    ] {
    assert_true(text.contains(part))
  }
  assert_false(text.contains("private"))
}

///|
test "event time units agree to one nanosecond above double integer precision" {
  let reference = @pairscope.score_events(
    "8800000000000000001", "8800000000000000003", "ns", "0.000001", "-0.000001",
  )
  assert_true(reference.contains("\"distance_unit\":\"ns\""))
  assert_true(reference.contains("\"pairs\":[[1,1,\"1\",1]]"))
  assert_false(reference.contains("8800000000"))
  for
    row in [
      ("us", "8800000000000000.001", "8800000000000000.003"),
      ("ms", "8800000000000.000001", "8800000000000.000003"),
      ("s", "8800000000.000000001", "8800000000.000000003"),
    ] {
    assert_eq(
      @pairscope.score_events(row.1, row.2, row.0, "0.000001", "-0.000001"),
      reference,
    )
  }
}

///|
test "event limits still apply when the opposite recording is empty" {
  let max = 86400000000000L
  let peak = @pairscope.evaluate_events(
    [9000000000000000000L],
    [9000000000000000000L],
    max,
    -max,
  )
  assert_eq(peak.p95_absolute, Some(max))
  for
    row in [
      ([2L, 1L], [], 0L, 0L),
      ([], [2L, 1L], 0L, 0L),
      ([-1L], [], 0L, 0L),
      ([], [9000000000000000001L], 0L, 0L),
      ([], [], -1L, 0L),
      ([], [], max + 1L, 0L),
      ([], [], 0L, -max - 1L),
      ([], Array::make(50001, 0L), 0L, 0L),
      (Array::make(1000, 0L), Array::make(1500, 0L), 0L, 0L),
    ] {
    let failed = try {
      ignore(@pairscope.evaluate_events(row.0, row.1, row.2, row.3))
      false
    } catch {
      @pairscope.Invalid(_) => true
    }
    assert_true(failed)
  }
  for
    row in [
      ("tick", "-1", "0"),
      ("tick", "0.25", "0"),
      ("tick", "0", "1.1"),
      ("tick", "86400000000001", "0"),
      ("tick", "0", "-86400000000001"),
      ("ms", "0.0000001", "0"),
      ("ns", "0", "1e5"),
      ("ticks", "0", "0"),
    ] {
    let doc = @pairscope.score_events("", "", row.0, row.1, row.2)
    assert_true(doc.contains("\"error\""))
  }
  let backwards = @pairscope.score_events("", "2\n1", "tick", "0", "0")
  assert_true(backwards.contains("第 2 行"))
}
