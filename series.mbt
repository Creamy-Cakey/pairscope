///|
/// A verified pair of monotone timestamp series for in-memory clients.
/// Data is copied at creation, so later mutations of caller arrays are safe.
struct Series {
  left : Array[Stamp]
  right : Array[Stamp]
}

///|
fn checked_rows(
  values : Array[Int64],
  name : String,
) -> Array[Stamp] raise AuditError {
  if values.is_empty() || values.length() > MAX_ROWS {
    raise Invalid("\{name}应包含 1 到 50000 条时间戳。")
  }
  let rows = []
  let mut last = -1L
  for i, n in values {
    if n < 0L || n > MAX_STAMP {
      raise Invalid("\{name}第 \{i+1} 条时间戳超出范围。")
    }
    if n < last {
      raise Invalid("\{name}第 \{i+1} 条时钟倒退，请分段输入。")
    }
    rows.push({ line: i + 1, ns: n, })
    last = n
  }
  rows
}

///|
/// Input values are integer nanoseconds. Equal timestamps are distinct samples.
pub fn Series::from_ns(
  a : Array[Int64],
  b : Array[Int64],
) -> Series raise AuditError {
  { left: checked_rows(a, "左轨"), right: checked_rows(b, "右轨"), }
}

///|
fn check_limits(t : Int64, shift : Int64) -> Unit raise AuditError {
  if t < 0L || t > MAX_WINDOW {
    raise Invalid("容差应在 0 到 86400000000000 纳秒之间。")
  }
  if shift < -MAX_WINDOW || shift > MAX_WINDOW {
    raise Invalid("偏移量的绝对值不能超过一天。")
  }
}

///|
/// Maximum number of strictly ordered, disjoint pairs. O(n+m) time and
/// constant extra space, even if the candidate set is too dense for audit.
pub fn Series::count_within(
  self : Series,
  tolerance_ns : Int64,
  offset_ns : Int64,
) -> Int32 raise AuditError {
  check_limits(tolerance_ns, offset_ns)
  capacity(self.left, self.right, tolerance_ns, offset_ns)
}

///|
/// Find the first whole-nanosecond window retaining at least 'target' pairs.
/// Returns None when a whole day is insufficient or a stream is too short.
/// Pair identities can change. This function never materializes candidates.
pub fn Series::tolerance_for(
  self : Series,
  target : Int32,
  offset_ns : Int64,
) -> Int64? raise AuditError {
  check_limits(0L, offset_ns)
  if target < 0 {
    raise Invalid("目标数量不能为负。")
  }
  if target > capacity(self.left, self.right, MAX_WINDOW, offset_ns) {
    return None
  }
  Some(tight_limit(self.left, self.right, MAX_WINDOW, offset_ns, target))
}

///|
/// Full assignment comparison, including candidate guard. The input arrays
/// stored in the returned report are independent copies of the series.
pub fn Series::compare(
  self : Series,
  tolerance_ns : Int64,
  offset_ns : Int64,
) -> Report raise AuditError {
  check_limits(tolerance_ns, offset_ns)
  preflight(self.left.copy(), self.right.copy(), tolerance_ns, offset_ns).report()
}

///|
/// Exact cardinality and tolerance diagnostics without building a graph.
/// This never computes a minimum-cost assignment or emits sample identities.
pub fn Series::summary(
  self : Series,
  tolerance_ns : Int64,
  offset_ns : Int64,
) -> Summary raise AuditError {
  check_limits(tolerance_ns, offset_ns)
  preflight(self.left, self.right, tolerance_ns, offset_ns).summary()
}
