///|
test "contested capacity and clock gaps have different causes" {
  let r = audit("0\n1\n2\n10\n100", "0\n2\n10", "ns", "0.000001", "0")
  let c = r.certificate
  assert_eq(c.cover_a, [3])
  assert_eq(c.cover_b, [0, 1])
  assert_eq(c.contended, [1])
  assert_eq(c.outside, [4])
  assert_eq(c.cover_a.length() + c.cover_b.length(), r.optimal.length())
}

///|
test "alternating reachability traverses several owners" {
  let r = audit("0\n2\n4\n6\n8", "1\n3\n5\n7", "ns", "0.000001", "0")
  let c = r.certificate
  assert_eq(c.cover_a, [])
  assert_eq(c.cover_b, [0, 1, 2, 3])
  assert_eq(c.contended.length(), 1)
  assert_eq(c.outside.length(), 0)
}
