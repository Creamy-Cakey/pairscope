///|
test "a native client can ask for a target without choosing a window" {
  let a = [0L, 4L]
  let s = @pairscope.Series::from_ns(a, [3L, 7L])
  a[0] = 100L
  assert_eq(s.count_within(0L, 0L), 0)
  assert_eq(s.count_within(1L, 0L), 1)
  assert_eq(s.tolerance_for(0, 0L), Some(0L))
  assert_eq(s.tolerance_for(1, 0L), Some(1L))
  assert_eq(s.tolerance_for(2, 0L), Some(3L))
  assert_eq(s.tolerance_for(3, 0L), None)
  assert_eq(s.tolerance_for(2, -3L), Some(0L))
  let r = s.compare(4L, 0L)
  assert_eq(r.optimal.length(), 2)
  assert_eq(r.tight_ns, 3L)
  r.left.clear()
  assert_eq(s.count_within(4L, 0L), 2)
}

///|
test "a count-only request can handle billions of implicit candidates" {
  let epoch = 1900000000000000000L
  let a = Array::make(50000, epoch)
  let b = Array::make(50000, epoch + 1L)
  let s = @pairscope.Series::from_ns(a, b)
  assert_eq(s.count_within(1L, 0L), 50000)
  assert_eq(s.tolerance_for(49999, 0L), Some(1L))
  assert_eq(s.tolerance_for(50000, -1L), Some(0L))
  let summary = s.summary(1L, 0L)
  assert_eq(summary.candidates, 2500000000L)
  assert_eq(summary.tight_edges, 2500000000L)
  assert_eq(summary.count, 50000)
  assert_eq(summary.tight_ns, 1L)
  assert_eq(summary.below_count, Some(0))
  assert_true(summary.json().stringify().contains("\"edges\":2500000000"))
}

///|
test "dense summary identifies the exact threshold to recover details" {
  let a = Array::makei(1000, i => i.to_int64() * 10L)
  let b = Array::makei(1000, i => i.to_int64() * 10L + 7L)
  let s = @pairscope.Series::from_ns(a, b)
  let summary = s.summary(10000L, -4L)
  assert_eq(summary.candidates, 1000000L)
  assert_eq(summary.count, 1000)
  assert_eq(summary.tight_ns, 3L)
  assert_eq(summary.tight_edges, 1000L)
  assert_eq(summary.below_count, Some(0))
  let detail = s.compare(summary.tight_ns, summary.offset)
  assert_eq(detail.optimal.length(), summary.count)
  assert_eq(detail.candidates.to_int64(), summary.tight_edges)
}

///|
test "window boundaries are inclusive; a target beyond one day is unreachable" {
  let day = 86400000000000L
  let s = @pairscope.Series::from_ns([0L], [day + 1L])
  assert_eq(s.tolerance_for(1, 0L), None)
  assert_eq(s.tolerance_for(1, -1L), Some(day))
  assert_eq(s.count_within(day, -1L), 1)
  assert_eq(s.count_within(day - 1L, -1L), 0)
}

///|
test "same timestamp rows remain distinct" {
  let s = @pairscope.Series::from_ns([1L, 1L, 1L], [1L, 1L])
  let r = s.compare(0L, 0L)
  assert_eq(r.nearest.length(), 3)
  assert_eq(r.optimal.length(), 2)
  assert_eq(r.tight_ns, 0L)
  assert_eq(r.optimal[1].b, 1)
}
