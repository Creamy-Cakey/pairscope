///|
test "banning one pair displaces a train of four and a 6 us margin becomes a tie" {
  let s = Series::from_ns(
    [0L, 14000L, 24000L, 34000L, 44000L, 60000L, 75997L, 90000L, 110000L],
    [
      600L, 9000L, 19000L, 29000L, 39000L, 49100L, 60100L, 71000L, 81000L, 89500L,
      116000L,
    ],
  )
  let r = s.margins(6000L, 0L, 50L, rank=1)
  assert_eq(r.total_ns, 32197L)
  assert_eq(r.pairs, s.align(6000L, 0L).pairs)
  assert_eq(r.margins, [
    None,
    Some(100L),
    Some(100L),
    Some(100L),
    Some(100L),
    None,
    Some(6L),
    None,
    None,
  ])
  assert_eq(r.guards, [
    Fixed,
    Exchange,
    Exchange,
    Exchange,
    Exchange,
    Fixed,
    Exchange,
    Fixed,
    Capacity,
  ])
  assert_eq(r.witness.unwrap().map(e => e.b), [0, 2, 3, 4, 5, 6, 7, 9, 10])
  assert_eq(r.scenario.unwrap().lower_on, [(1, 2), (2, 3), (3, 4), (4, 5)])
  assert_eq(s.margins(6000L, 0L, 10L).guards[1], Fixed)
  assert_eq(s.margins(6000L, 0L, 3L).guards[6], Exchange)
  assert_eq(s.margins(6000L, 0L, 2L).guards[6], Fixed)
}

///|
test "eligibility changes in an isolated block do not taint the rest" {
  let s = Series::from_ns([0L, 31041560L], [19836064L, 29188190L])
  let r = s.margins(20000000L, 0L, 500000L, rank=0)
  assert_eq(r.guards, [Capacity, Fixed])
  assert_eq(r.decided, [true, true])
  assert_eq(r.scenario.unwrap().lower_on, [(1, 1)])
  let a = Series::from_ns([0L, 4L, 8L], [0L, 3L, 5L, 8L])
  assert_eq(a.margins(4L, 0L, 1L).guards, [Fixed, Exchange, Fixed])
  assert_eq(a.margins(4L, 0L, 0L).guards, [Fixed, Exchange, Fixed])
  assert_eq(a.margins(4L, 0L, 5L, rank=2).scenario.unwrap().lower_on, [])
  let z = Series::from_ns([8L], [9L])
  assert_true(z.margins(0L, 0L, 2L).pairs.is_empty())
  let y = Series::from_ns([0L, 10L], [2L, 10L])
  assert_eq(y.margins(1L, 0L, 1L).guards, [Fixed])
}

///|
test "large rectangular blocks keep independent nearest choices in both orientations" {
  let a = [10L, 50L, 90L]
  let b = [0L, 9L, 30L, 49L, 51L, 65L, 85L, 90L, 100L]
  for s in [Series::from_ns(a, b), Series::from_ns(b, a)] {
    let r = s.margins(100L, 0L, 1L, rank=1)
    assert_eq(r.guards, [Fixed, Exchange, Fixed])
    assert_eq(r.scenario.unwrap().lower_on.length(), 3)
    assert_eq(r.decided, [true, true, true])
  }
}

///|
test "global fallback handles a dense strip and never invents a budget certificate" {
  // More than 30 columns survive pruning. A locally ambiguous island
  // cannot spend its detour savings on an unrelated distant rank.
  let taps = Array::makei(32, i => if i < 4 { 0L } else { 100L * i.to_int64() })
  let extra = Array::makei(34, i => {
    if i < 6 {
      0L
    } else {
      100L * (i - 2).to_int64()
    }
  })
  let guarded = Series::from_ns(taps, extra).margins(5000L, 0L, 1L)
  assert_eq(guarded.guards[0], Exchange)
  assert_eq(guarded.guards[10], Fixed)
  assert_true(guarded.decided[0])
  assert_true(
    Series::from_ns(taps, extra).margins(5000L, 0L, 1L, rank=0).scenario
    is Some(_),
  )
  assert_eq(
    Series::from_ns(taps, taps).margins(5000L, 0L, 1L).guards,
    Array::make(32, Fixed),
  )
  let near_a = Array::makei(32, i => 100L * i.to_int64())
  let near_b = Array::makei(34, i => {
    if i < 2 {
      0L
    } else {
      100L * (i - 2).to_int64()
    }
  })
  for s in [Series::from_ns(near_a, near_b), Series::from_ns(near_b, near_a)] {
    let v = s.margins(5000L, 0L, 1L, rank=0)
    assert_eq(v.guards[0], Exchange)
    assert_eq(v.guards[3], Fixed)
    assert_eq(v.scenario.unwrap().lower_on.length(), 32)
  }
  assert_eq(
    Series::from_ns(Array::make(8, 0L), Array::make(8, 2L)).margins(2L, 0L, 1L).guards,
    Array::make(8, Capacity),
  )
  let cascade = Series::from_ns([0L, 0L, 0L, 0L, 0L], [
    0L, 0L, 0L, 0L, 0L, 0L, 0L,
  ])
  assert_eq(cascade.margins(1L, 0L, 1L).guards, Array::make(5, Exchange))
  let boundary = Series::from_ns([0L, 100L], [0L, 0L, 100L, 100L])
  assert_eq(boundary.margins(101L, 0L, 1L).guards, [Exchange, Exchange])
  let diagonals = Array::makei(8, i => i.to_int64() * 10L)
  assert_true(
    small_chains(
      diagonals.mapi((i, _) => Pair::{ a: i, b: i, residual: 0L, }),
      0,
    )
    is None,
  )
  let s = Series::from_ns(Array::make(4, 5L), Array::make(4, 5L))
  assert_eq(s.margins(2L, 0L, 1L).guards, Array::make(4, Fixed))
  let d = Series::from_ns(Array::make(8, 5L), Array::make(9, 5L))
  assert_eq(d.margins(2L, 0L, 1L).guards, Array::make(8, Exchange))
  let a = Array::makei(9, i => 10L * i.to_int64() + 5L)
  let b = Array::makei(10, i => 10L * i.to_int64())
  let c = Series::from_ns(a, b)
  // Even when capacity can change, a nominal tie already proves variability.
  assert_eq(c.margins(5L, 0L, 1L).decided, Array::make(9, true))
  assert_true(c.margins(7L, 0L, 1L).guards.contains(Exchange))
  let near = Array::makei(1500, i => if i < 800 { 0L } else { 2L })
  let dense = Series::from_ns(Array::make(800, 0L), near)
  assert_true(dense.margins(1L, 0L, 1L).guards.contains(Budget))
  assert_true(
    analyze_margins(
      Array::make(800, "0").join("\n"),
      near.map(n => n.to_string()).join("\n"),
      "ns",
      "0.000001",
      "0",
      "0.000001",
      "",
    ).contains("budget"),
  )
  let z = Array::make(6, 0L)
  assert_eq(
    Series::from_ns(z, z).margins(1L, 0L, 1L).guards,
    Array::make(6, Fixed),
  )
  let alt = [0L, 0L, 0L, 0L, 10L, 20L, 23L, 23L]
  let base = [0L, 0L, 0L, 0L, 10L, 20L]
  let rr = Series::from_ns(base, alt).margins(25L, 0L, 1L)
  assert_eq(rr.guards[4], Fixed)
  let many = Array::makei(8, i => i.to_int64() * 10L)
  assert_eq(
    Series::from_ns(many, many).margins(8L, 0L, 1L).guards,
    Array::make(8, Fixed),
  )
  let uneven = Series::from_ns([0L, 0L, 0L, 0L, 4L], [0L, 4L, 4L, 4L, 4L])
  ignore(uneven.margins(3L, 0L, 2L))
}

///|
test "text interface uses original lines and validates selection and range" {
  let a = Series::from_ns([0L], [1L])
  expect_invalid(() => ignore(a.margins(2L, 0L, 1L, rank=-1)))
  expect_invalid(() => ignore(a.margins(2L, 0L, 1L, rank=1)))
  expect_invalid(() => ignore(a.margins(2L, 0L, MAX_WINDOW)))
  expect_invalid(() => {
    ignore(a.margins(2L, 0L, 1L).stable_pairs(min_margin_ns=-1L))
  })
  for r in ["0", "3", "1.1"] {
    assert_true(
      analyze_margins("0", "0", "ns", "1", "0", "0", r).contains("\"error\""),
    )
  }
  let ans = analyze_margins(
    "timestamp\n4.997", "0\n10", "ms", "6", "0", "0.003", "1",
  )
  assert_true(ans.contains("[2,1,\"-4997000\",\"6000\"]"))
  assert_true(ans.contains("\"lower_on\":[[2,2]]"))
  assert_true(
    analyze_margins("1", "1", "ns", "0", "0", "0", "").contains(
      "\"scenario\":null",
    ),
  )
  assert_true(
    analyze_margins("1", "2", "ms", "1", "0", "0.1", "").contains("capacity"),
  )
}

///|
test "a concrete adverse setting proves changes outside the small solver" {
  let hard = Series::from_ns([1L, 6L, 10L, 14L, 19L, 24L, 27L, 27L, 29L], [
    1L, 5L, 5L, 9L, 11L, 15L, 19L, 19L, 19L, 20L, 21L, 24L, 27L,
  ])
  let pending = hard.margins(60L, 0L, 1L, rank=7)
  assert_false(pending.decided[7])
  assert_true(pending.scenario is None)
  let left = Array::makei(32, i => {
    if i < 4 {
      i.to_int64() * 2L
    } else {
      i.to_int64() * 100L
    }
  })
  let right = Array::makei(34, i => {
    if i < 4 {
      i.to_int64()
    } else {
      left[i - 2]
    }
  })
  let s = Series::from_ns(left, right)
  let first = s.margins(5000L, 0L, 1L, rank=0)
  assert_eq(first.scenario.unwrap().lower_on[0], (0, 1))
  let fourth = s.margins(5000L, 0L, 1L, rank=3)
  assert_true(fourth.scenario is Some(_))
  let w = Series::from_ns(
    Array::makei(32, i => i.to_int64() * 10L + 5L),
    Array::makei(34, i => i.to_int64() * 10L),
  )
  let u = w.margins(6L, 0L, 1L, rank=1)
  assert_true(u.scenario is Some(_))
}
