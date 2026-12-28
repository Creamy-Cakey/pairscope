///|
test "losing skips can beat one baseline without ever becoming optimal" {
  let x = prepare("4\n7\n9\n10", "2\n3\n6\n8\n10", "ns", "0.000005", "0")
  let pairs = x.align().pairs
  guard one_skip(x, 1L, pairs, 0, 4, 0, 0, 0) is Some((g, Some(s))) else {
    fail("missing opposite skip")
  }
  assert_eq(g, [Exchange, Fixed, Fixed, Fixed])
  assert_eq(s.lower_on, [(0, 0), (1, 2), (2, 3), (3, 4)])
  assert_eq(s.a, (0, 3))
  assert_eq(s.b, (0, 4))
  guard one_skip(x, 1L, pairs, 0, 4, 0, 0, 3) is Some((_, None)) else {
    fail("the last rank is invariant")
  }
}

///|
test "a shifted long A track and global row and rank indices" {
  let x = prepare("5\n7", "3", "ns", "0.000002", "0.000003")
  let pairs : Array[Pair] = [
    { a: 0, b: 1, residual: 0L, },
    { a: 3, b: 6, residual: 1L, },
  ]
  guard one_skip(x, 1L, pairs, 1, 2, 3, 6, 1) is Some((g, Some(s))) else {
    fail("both choices can win")
  }
  assert_eq(g, [Exchange])
  assert_eq(s.a, (3, 4))
  assert_eq(s.b, (6, 6))
  assert_eq(s.lower_on, [(4, 6)])
}

///|
test "unusable edges break exchange intervals and never contribute to sums" {
  let x = prepare(
    "0\n0\n0", "0\n0\n0\n9000000000000000000", "ns", "0.000001", "0",
  )
  let pairs = x.align().pairs
  guard one_skip(x, 1L, pairs, 0, 3, 0, 0, -1) is Some((g, None)) else {
    fail("all three diagonal rows are forced")
  }
  assert_eq(g, [Fixed, Fixed, Fixed])
  assert_true(one_skip(x, 1L, pairs, 0, 2, 0, 0, -1) is None)
  assert_true(one_skip(x, 2L, pairs, 0, 3, 0, 0, -1) is None)
  let same = prepare("0", "0", "ns", "0", "0")
  assert_true(one_skip(same, 0L, [], 0, 1, 0, 0, -1) is None)
  let unstable = prepare("1", "0\n2", "ns", "0.000001", "0")
  assert_true(one_skip(unstable, 1L, [], 0, 1, 0, 0, -1) is None)
}
