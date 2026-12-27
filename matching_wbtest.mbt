///|
test "the nearest and greedy counterexample" {
  let r = audit("0\n4", "3\n7", "ms", "4", "0")
  assert_eq(r.candidates, 3)
  assert_eq(r.nearest.length(), 2)
  assert_eq(r.nearest[0].b, r.nearest[1].b)
  assert_eq(r.greedy.length(), 1)
  assert_eq(r.optimal.length(), 2)
  assert_eq(r.optimal[1].residual, 3000000L)
}

///|
test "secondary cost, signed offset, ties, exact tolerance" {
  let r = audit("0\n5\n9", "4\n7", "ms", "4", "1")
  assert_eq(r.optimal[0].a, 1)
  assert_eq(r.optimal[1].a, 2)
  assert_eq(r.optimal[1].residual, -1000000L)
  let s = audit("0\n0\n2", "0\n0\n1", "ns", "0", "0")
  assert_eq(s.nearest[1].b, 0)
  assert_eq(s.optimal.length(), 2)
  assert_eq(s.optimal[0].b, 0)
  let t = audit("0", "5", "ms", "4", "-1")
  assert_eq(t.optimal[0].residual, 4000000L)
}

///|
test "no candidates and dense input guard" {
  let a = audit("0", "20", "ms", "1", "0")
  assert_eq(a.optimal.length(), 0)
  assert_eq(a.curve[0].1, 0)
  let xs = Array::make(708, "0").join("\n")
  let status = try {
    ignore(audit(xs, xs, "ns", "0", "0"))
    false
  } catch {
    Invalid(_) => true
  }
  assert_true(status)
}
