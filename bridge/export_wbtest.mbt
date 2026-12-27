///|
test "the browser entry point delegates to the typed library" {
  let r = analyze("0\n4", "3\n7", "ms", "4", "0")
  assert_eq(r, @core.analyze("0\n4", "3\n7", "ms", "4", "0"))
  assert_true(r.contains("\"reused\":1"))
  assert_true(r.contains("\"tight_ms\":3"))
}
