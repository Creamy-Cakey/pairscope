///|
test "only a joint optimum counts, not every in-window or maximum-cardinality edge" {
  let s = @pairscope.Series::from_ns([0L, 10L, 20L], [0L, 9L, 11L, 20L])
  let x = s.align(20L, 0L)
  assert_eq(x.candidates, 12L)
  assert_eq(x.examined, 6)
  assert_eq(x.stability.choices, [1, 2, 1])
  assert_eq(x.stability.forced_count, 2)
  assert_true(x.pairs[1] != x.stability.alternative[1])
  assert_eq(x.pairs[1].residual.abs(), 1L)
  assert_eq(x.stability.alternative[1].residual.abs(), 1L)
  let y = s.align(20L, 1L)
  assert_eq(y.stability.choices, [1, 1, 1])
  assert_true(y.stability.alternative.is_empty())
}

///|
test "ties at neighboring ranks are not independent" {
  let s = @pairscope.Series::from_ns([0L, 0L], [0L, 0L, 0L])
  let solution = s.align(0L, 0L)
  assert_eq(solution.stability.choices, [2, 2])
  assert_eq(solution.stability.forced_count, 0)
  assert_true(
    solution.stability.alternative[0].b < solution.stability.alternative[1].b,
  )
}

///|
test "unmatched heads and tails still allow exact recovery in a dense interior" {
  let a = Array::makei(1100, i => if i < 100 { 0L } else { 10L })
  let b = Array::makei(1100, i => if i < 1000 { 10L } else { 20L })
  let x = @pairscope.Series::from_ns(a, b).align(0L, 0L)
  assert_eq(x.candidates, 1000000L)
  assert_eq(x.examined, 1000)
  assert_eq(x.stability.forced_count, 1000)
  assert_eq(x.pairs[0].a, 100)
  assert_eq(x.pairs[999].b, 999)
}

///|
test "invalid exact settings and a genuinely wide band fail closed" {
  let s = @pairscope.Series::from_ns(
    Array::make(1000, 0L),
    Array::make(1500, 0L),
  )
  for limits in [(-1L, 0L), (0L, 86400000000001L), (0L, 0L)] {
    let failed = try {
      ignore(s.align(limits.0, limits.1))
      false
    } catch {
      @pairscope.Invalid(_) => true
    }
    assert_true(failed)
  }
  assert_eq(s.summary(0L, 0L).count, 1000)
}

///|
test "exact text report keeps original indices and a complete second optimum" {
  let doc = @pairscope.analyze_exact(
    "timestamp\n0\n10\n20", "0\n9\n11\n20", "ms", "1", "0",
  )
  assert_true(doc.contains("\"version\":\"exact-1.0\""))
  assert_true(doc.contains("\"choices\":[1,2,1]"))
  assert_true(doc.contains("\"forced_count\":2"))
  assert_true(doc.contains("\"alternative\":[[0,0,0],[1,1,-1],[2,3,0]]"))
  assert_true(doc.contains("\"line\":4,\"ns\":\"20000000\""))
  let bad = @pairscope.analyze_exact("1\n0", "0", "ns", "0", "0")
  assert_true(bad.contains("\"error\"") && bad.contains("第 2 行"))
}
