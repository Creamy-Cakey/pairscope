///|
test "the browser entry point delegates to the typed library" {
  let r = analyze("0\n4", "3\n7", "ms", "4", "0")
  assert_eq(r, @core.analyze("0\n4", "3\n7", "ms", "4", "0"))
  assert_true(r.contains("\"reused\":1"))
  assert_true(r.contains("\"tight_ms\":3"))
  assert_eq(analyze_auto("0\n4", "3\n7", "ms", "4", "0"), r)
  assert_eq(
    analyze_auto("1\n0", "3", "ms", "4", "0"),
    analyze("1\n0", "3", "ms", "4", "0"),
  )
}

///|
test "one edge over the budget selects a compact, aggregate-only response" {
  let a = Array::make(1000, "0").join("\n") + "\n1"
  let b = Array::make(500, "0").join("\n") + "\n1"
  let r = analyze_auto(a, b, "ns", "0", "0")
  assert_true(r.contains("\"mode\":\"summary\""))
  assert_true(r.contains("\"edges\":500001"))
  assert_true(r.contains("\"count\":501"))
  assert_true(r.contains("\"tight_ns\":\"0\""))
  assert_true(r.contains("\"below_count\":null"))
  assert_false(r.contains("\"pairs\""))
  assert_false(r.contains("\"left\":"))
  assert_true(analyze(a, b, "ns", "0", "0").contains("\"error\""))
  let exact = analyze_exact(a, b, "ns", "0", "0")
  assert_true(exact.contains("\"mode\":\"exact\""))
  assert_true(exact.contains("\"edges\":500001"))
  assert_true(exact.contains("\"count\":501"))
}
