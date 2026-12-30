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
test "mixed physical line endings preserve row identity and time order" {
  let xs = parse_stream(
    "\u{feff}timestamp,tag\r0,📷\r\n# note\r\r1,b\n2,c\r", "ns", "A",
  )
  assert_eq(xs.length(), 3)
  assert_eq(xs[0].line, 2)
  assert_eq(xs[1].line, 5)
  assert_eq(xs[2].line, 6)
  assert_eq(xs[2].ns, 2L)
  let reason = try {
    ignore(parse_stream("t\r\n2,a\r\r\n1,b", "ns", "B"))
    ""
  } catch {
    Invalid(message) => message
  }
  assert_eq(reason, "B第 4 行时钟倒退，请分段导入。")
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
