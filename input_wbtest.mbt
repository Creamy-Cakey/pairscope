///|
test "epoch nanoseconds survive decimal conversion" {
  let xs = parse_stream(
    "\u{feff}# raw\r\ntimestamp,path\r\n\"1700000000.000000001\",a\n1700000000.000000002,b",
    "s", "A",
  )
  assert_eq(xs[0].line, 3)
  assert_eq(xs[0].ns, 1700000000000000001L)
  assert_eq(xs[1].ns - xs[0].ns, 1L)
}

///|
test "bounds, fractional units and malformed numbers" {
  assert_eq(
    decimal_ns("9000000000000000000", 0, false),
    Some(9000000000000000000L),
  )
  assert_eq(decimal_ns("9000000000000000001", 0, false), None)
  assert_eq(decimal_ns("-0.000001", 6, true), Some(-1L))
  assert_eq(decimal_ns("0.0000000010", 9, false), Some(1L))
  assert_eq(decimal_ns("0.0000000011", 9, false), None)
  assert_eq(decimal_ns(".1", 3, false), Some(100L))
  assert_eq(decimal_ns("1..2", 3, false), None)
  assert_eq(decimal_ns("1e5", 0, false), None)
  assert_eq(decimal_ns("-", 0, true), None)
  assert_eq(decimal_ns("+", 0, false), None)
  assert_eq(decimal_ns(".", 0, false), None)
  assert_eq(window_value("0.125", false), 125000L)
}
