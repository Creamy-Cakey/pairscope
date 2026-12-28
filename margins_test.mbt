///|
test "a six microsecond lead survives 2999 ns of jitter and ties at 3000" {
  let s = @pairscope.Series::from_ns([4997000L, 30000000L], [
    0L, 10000000L, 30000000L,
  ])
  let near = s.margins(6000000L, 0L, 2999L, rank=0)
  let tie = s.margins(6000000L, 0L, 3000L, rank=0)
  assert_eq(near.margins, [Some(6000L), None])
  assert_eq(near.stable_pairs().length(), 2)
  assert_eq(near.stable_pairs(min_margin_ns=5999L).length(), 2)
  assert_eq(near.stable_pairs(min_margin_ns=6000L).length(), 1)
  assert_eq(tie.stable_pairs().map(p => (p.a, p.b)), [(1, 2)])
  assert_eq(tie.witness.unwrap()[0].b, 1)
  assert_eq(tie.scenario.unwrap().lower_on, [(0, 1)])
}
