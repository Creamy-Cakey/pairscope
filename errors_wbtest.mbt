///|
fn expect_invalid(action : () -> Unit raise AuditError) -> Unit raise {
  let rejected = try {
    action()
    false
  } catch {
    Invalid(reason) => reason.length() > 0
  }
  assert_true(rejected)
}

///|
test "reject mixed units, missing values, clock resets and corrupt windows" {
  for
    (text, unit, window, shift) in [
      ("# none\nt", "s", "0", "0"),
      ("1\n0", "ns", "1", "0"),
      ("0\n1e0", "ms", "1", "0"),
      ("0", "minutes", "1", "0"),
      ("0", "ms", "86400000.000001", "0"),
      ("0", "ns", "0", "-86400000.000001"),
      ("9000000001", "s", "0", "0"),
      (Array::make(50001, "1").join("\n"), "ns", "0", "0"),
    ] {
    expect_invalid(() => ignore(audit(text, "0", unit, window, shift)))
  }
  assert_eq(parse_stream("7.024", "us", "A")[0].ns, 7024L)
}

///|
test "guard raw arrays and offsets before any addition or abs" {
  for
    bad in [[], [-1L], [2L, 1L], [9000000000000000001L], Array::make(50001, 1L)] {
    expect_invalid(() => ignore(Series::from_ns(bad, [0L])))
    expect_invalid(() => ignore(Series::from_ns([1L], bad)))
  }
  let s = Series::from_ns([0L], [0L])
  expect_invalid(() => ignore(s.compare(-1L, 0L)))
  expect_invalid(() => ignore(s.summary(-1L, 0L)))
  expect_invalid(() => ignore(s.summary(0L, MAX_WINDOW + 1L)))
  expect_invalid(() => ignore(s.tolerance_for(-1, 0L)))
  expect_invalid(() => ignore(s.count_within(0L, -9223372036854775808L)))
  expect_invalid(() => ignore(s.compare(9223372036854775807L, 0L)))
}

///|
test "the exact current threshold occurs in a clamped sweep" {
  let t = 43200000000001L
  let s = Series::from_ns([0L], [t])
  let r = s.compare(t, 0L)
  assert_true(r.curve.contains((t, 1)))
  assert_eq(r.tight_ns, t)
}

///|
test "report adapter retains large ns and renders error paths as JSON" {
  let hi = "8999999999999999999"
  let doc = analyze(hi, "9000000000000000000", "ns", "0.000001", "0")
  assert_true(doc.contains("\"" + hi + "\""))
  assert_true(doc.contains("\"tight_ns\":\"1\""))
  let msg = analyze("0", "1\n0", "ms", "4", "0")
  assert_true(msg.contains("\"error\""))
  assert_true(msg.contains("第 2 行"))
  let empty = analyze("0", "1", "ms", "0", "0")
  assert_true(empty.contains("\"outside\":[0]"))
}
