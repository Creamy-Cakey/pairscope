///|
/// Each end is a zero-based sample index. Positive residual means a late B.
#derive(Debug, Eq)
pub struct Pair {
  a : Int32
  b : Int32
  residual : Int64
}

///|
/// Curves are in integer nanoseconds here. The JSON adapter exposes milliseconds.
pub struct Report {
  left : Array[Stamp]
  right : Array[Stamp]
  offset : Int64
  tolerance : Int64
  candidates : Int32
  tight_ns : Int64
  certificate : Certificate
  nearest : Array[Pair]
  greedy : Array[Pair]
  optimal : Array[Pair]
  stability : Stability
  curve : Array[(Int64, Int32)]
}

///|
/// Both endpoints advance monotonically. Use the same half-open spans for
/// preflight and enumeration so their inclusive tolerance rules cannot drift.
fn scan_windows(
  xs : Array[Stamp],
  ys : Array[Stamp],
  limit : Int64,
  offset : Int64,
  visit : (Int32, Int32, Int32) -> Unit,
) -> Unit {
  let mut lo = 0
  let mut hi = 0
  for i, x in xs {
    let base = x.ns - offset
    while lo < ys.length() && ys[lo].ns < base - limit {
      lo += 1
    }
    if hi < lo {
      hi = lo
    }
    while hi < ys.length() && ys[hi].ns <= base + limit {
      hi += 1
    }
    if hi > lo {
      visit(i, lo, hi)
    }
  }
}

///|
/// Even valid input can have 50,000² edges, exceeding signed Int32.
fn count_edges(
  xs : Array[Stamp],
  ys : Array[Stamp],
  limit : Int64,
  offset : Int64,
) -> Int64 {
  let mut count = 0L
  scan_windows(xs, ys, limit, offset, fn(_, lo, hi) {
    count += (hi - lo).to_int64()
  })
  count
}

///|
/// An exact preflight before any allocation proportional to edge count.
priv struct Analysis {
  left : Array[Stamp]
  right : Array[Stamp]
  tolerance : Int64
  offset : Int64
  edges : Int64
}

///|
fn preflight(
  left : Array[Stamp],
  right : Array[Stamp],
  tolerance : Int64,
  offset : Int64,
) -> Analysis {
  {
    left,
    right,
    tolerance,
    offset,
    edges: count_edges(left, right, tolerance, offset),
  }
}

///|
/// Produce a sparse feasibility graph. Within each row, visit column indices
/// in descending order. This is what makes in-place Fenwick updates safe.
fn Analysis::candidates(
  self : Analysis,
  nearest : Array[Pair],
) -> Array[Pair] raise AuditError {
  if self.edges > MAX_EDGES.to_int64() {
    raise Invalid(
      "候选配对超过 500000 条。请缩小容差，或按采集片段分别检查。",
    )
  }
  let edges = Array(capacity=self.edges.to_int())
  scan_windows(self.left, self.right, self.tolerance, self.offset, fn(
    i,
    lo,
    hi,
  ) {
    let base = self.left[i].ns - self.offset
    let mut best = edges.length()
    for j = hi - 1; j >= lo; j = j - 1 {
      let p : Pair = { a: i, b: j, residual: self.right[j].ns - base, }
      edges.push(p)
      // Equal residuals go to the earlier source row.
      if p.residual.abs() <= edges[best].residual.abs() {
        best = edges.length() - 1
      }
    }
    nearest.push(edges[best])
  })
  edges
}

///|
/// Error-priority assignment. Deliberately permits crossings, unlike optimal.
/// Mutates the edges array, so call only after the ordered pass.
fn cheapest_first(edges : Array[Pair], n : Int32, m : Int32) -> Array[Pair] {
  edges.sort_by(fn(x, y) {
    let d = x.residual.abs().compare(y.residual.abs())
    if d != 0 {
      d
    } else if x.a != y.a {
      x.a - y.a
    } else {
      x.b - y.b
    }
  })
  let a = Array::make(n, false)
  let b = Array::make(m, false)
  let out = []
  for p in edges {
    if !a[p.a] && !b[p.b] {
      a[p.a] = true
      b[p.b] = true
      out.push(p)
    }
  }
  out.sort_by(fn(x, y) { x.a - y.a })
  out
}

///|
priv struct Chain {
  count : Int32
  cost : Int64
  prev : Int32
}

///|
/// Path index zero denotes the empty chain. Resolve remaining ties by first
/// visitation, which makes runs deterministic without claiming uniqueness.
fn better(paths : Array[Chain], x : Int32, y : Int32) -> Int32 {
  let a = paths[x]
  let b = paths[y]
  if a.count != b.count {
    if a.count > b.count {
      x
    } else {
      y
    }
  } else if a.cost != b.cost {
    if a.cost < b.cost {
      x
    } else {
      y
    }
  } else if x < y {
    x
  } else {
    y
  }
}

///|
/// Count choices by *rank* among all chains optimizing both objectives.
/// A rank with one choice is forced. Other choices need not be independent.
/// The witness is a complete second optimum or [] for a unique optimum.
pub struct Stability {
  forced_count : Int32
  choices : Array[Int32]
  alternative : Array[Pair]
}

///|
fn query_path(paths : Array[Chain], tree : Array[Int32], col : Int32) -> Int32 {
  let mut k = col
  let mut result = 0
  while k > 0 {
    result = better(paths, result, tree[k])
    k -= k & -k
  }
  result
}

///|
fn put_path(
  paths : Array[Chain],
  tree : Array[Int32],
  col : Int32,
  id : Int32,
) -> Unit {
  let mut k = col + 1
  while k < tree.length() {
    tree[k] = better(paths, tree[k], id)
    k += k & -k
  }
}

///|
fn trace_path(
  paths : Array[Chain],
  edges : Array[Pair],
  start : Int32,
  dest : Array[Pair],
) -> Unit {
  let mut id = start
  while id != 0 {
    dest.push(edges[id - 1])
    id = paths[id].prev
  }
}

///|
/// Longest increasing chain in the sparse candidate graph, with minimum
/// accumulated L1 distance as secondary criterion. A prefix query for j
/// reads only columns < j. Later writes of the same row are all to the left.
fn ordered(edges : Array[Pair], width : Int32) -> (Array[Pair], Stability) {
  let paths : Array[Chain] = Array(capacity=edges.length() + 1)
  paths.push({ count: 0, cost: 0L, prev: 0, })
  let tree = Array::make(width + 1, 0)
  let mut winner = 0
  for e in edges {
    let parent = query_path(paths, tree, e.b)
    let prev = paths[parent]
    let id = paths.length()
    paths.push({
      count: prev.count + 1,
      cost: prev.cost + e.residual.abs(),
      prev: parent,
    })
    winner = better(paths, winner, id)
    put_path(paths, tree, e.b, id)
  }
  let out = []
  trace_path(paths, edges, winner, out)
  out.rev_in_place()
  let goal = paths[winner]
  let choices = Array::make(goal.count, 0)
  let alternative = []
  let reverse = Array::make(width + 1, 0)
  // At id, parents are still intact below id. Above id we now have
  // successor pointers. Both halves of a witness coexist at this instant.
  for id = edges.length(); id > 0; id = id - 1 {
    let edge = edges[id - 1]
    let col = width - 1 - edge.b
    let next = query_path(paths, reverse, col)
    let prefix = paths[id]
    let suffix = paths[next]
    if prefix.count + suffix.count == goal.count &&
      prefix.cost + suffix.cost == goal.cost {
      let rank = prefix.count - 1
      choices[rank] += 1
      if alternative.is_empty() && edge != out[rank] {
        trace_path(paths, edges, id, alternative)
        alternative.rev_in_place()
        trace_path(paths, edges, next, alternative)
      }
    }
    paths[id] = {
      count: suffix.count + 1,
      cost: suffix.cost + edge.residual.abs(),
      prev: next,
    }
    put_path(paths, reverse, col, id)
  }
  let mut forced_count = 0
  for n in choices {
    if n == 1 {
      forced_count += 1
    }
  }
  (out, { forced_count, choices, alternative, })
}

///|
/// For cardinality alone, pair the earliest feasible heads. An earlier
/// infeasible head cannot meet any later opposite record. Exchange the first
/// edge of an optimal chain for feasible heads without shortening the tail.
fn capacity(
  a : Array[Stamp],
  b : Array[Stamp],
  t : Int64,
  offset : Int64,
) -> Int32 {
  let mut i = 0
  let mut j = 0
  let mut count = 0
  while i < a.length() && j < b.length() {
    let d = b[j].ns + offset - a[i].ns
    if d < -t {
      j += 1
    } else if d > t {
      i += 1
    } else {
      i += 1
      j += 1
      count += 1
    }
  }
  count
}

///|
/// Smallest integer tolerance preserving the maximum count. The identities
/// of the selected pairs and their total cost can change at the threshold.
fn tight_limit(
  a : Array[Stamp],
  b : Array[Stamp],
  t : Int64,
  offset : Int64,
  count : Int32,
) -> Int64 {
  if count == 0 {
    return 0L
  }
  // An increasing bijection between equal-length streams must map i to i.
  // Its largest absolute residual is the exact threshold, even for ties.
  if count == a.length() && count == b.length() {
    let mut peak = 0L
    for i, x in a {
      peak = peak.max((b[i].ns + offset - x.ns).abs())
    }
    return peak
  }
  let mut lo = 0L
  let mut hi = t
  while lo < hi {
    let mid = lo + (hi - lo) / 2L
    if capacity(a, b, mid, offset) >= count {
      hi = mid
    } else {
      lo = mid + 1L
    }
  }
  lo
}

///|
fn sweep(
  a : Array[Stamp],
  b : Array[Stamp],
  t : Int64,
  offset : Int64,
) -> Array[(Int64, Int32)] {
  let end = if t == 0L { 1000000L } else { (2L * t).min(MAX_WINDOW) }
  let out = []
  let mut last = -1L
  // Once the shorter stream is saturated, widening the window cannot
  // change cardinality. Keep all the curve points but skip extra passes.
  let ceiling = a.length().min(b.length())
  let mut count = 0
  fn append(window : Int64) -> Unit {
    if count < ceiling {
      count = capacity(a, b, window, offset)
    }
    out.push((window, count))
  }
  for k in 0..<17 {
    let value = end * k.to_int64() / 16L
    if value == last {
      continue
    }
    if last < t && t < value {
      append(t)
    }
    append(value)
    last = value
  }
  out
}

///|
/// Compare three assignments on the same inclusive tolerance window.
/// The last two arguments are decimal milliseconds independent of input unit.
pub fn audit(
  left_text : String,
  right_text : String,
  unit : String,
  tolerance_ms : String,
  offset_ms : String,
) -> Report raise AuditError {
  prepare(left_text, right_text, unit, tolerance_ms, offset_ms).report()
}

///|
fn prepare(
  left_text : String,
  right_text : String,
  unit : String,
  tolerance_ms : String,
  offset_ms : String,
) -> Analysis raise AuditError {
  let tolerance = window_value(tolerance_ms, false)
  let offset = window_value(offset_ms, true)
  let left = parse_stream(left_text, unit, "左轨")
  let right = parse_stream(right_text, unit, "右轨")
  preflight(left, right, tolerance, offset)
}

///|
fn Analysis::report(self : Analysis) -> Report raise AuditError {
  let { left, right, tolerance, offset, .. } = self
  let nearest = []
  let edges = self.candidates(nearest)
  let (optimal, stability) = ordered(edges, right.length())
  let certificate = certify(left.length(), right.length(), edges, optimal)
  let greedy = cheapest_first(edges, left.length(), right.length())
  {
    left,
    right,
    tolerance,
    offset,
    candidates: edges.length(),
    certificate,
    tight_ns: tight_limit(left, right, tolerance, offset, optimal.length()),
    nearest,
    greedy,
    optimal,
    stability,
    curve: sweep(left, right, tolerance, offset),
  }
}
