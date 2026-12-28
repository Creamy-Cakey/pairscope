///|
/// A minimum-cost maximum chain at the requested tolerance. candidates is
/// the size of the original graph, examined the edge count after pruning.
pub struct Alignment {
  candidates : Int64
  examined : Int32
  pairs : Array[Pair]
  stability : Stability
}

///|
/// Greedily pair the first feasible heads, or the last feasible tails.
/// At each rank both coordinates bound every maximum chain on that side.
fn extreme_chain(self : Analysis, backwards : Bool) -> Array[Pair] {
  let { left, right, tolerance, offset, .. } = self
  let step = if backwards { -1 } else { 1 }
  let mut i = if backwards { left.length() - 1 } else { 0 }
  let mut j = if backwards { right.length() - 1 } else { 0 }
  let out = []
  while i >= 0 && i < left.length() && j >= 0 && j < right.length() {
    let residual = right[j].ns + offset - left[i].ns
    if residual.abs() <= tolerance {
      out.push({ a: i, b: j, residual, })
      i += step
      j += step
    } else if (residual < 0L) != backwards {
      j += step
    } else {
      i += step
    }
  }
  if backwards {
    out.rev_in_place()
  }
  out
}

///|
/// Let F and R be the earliest and latest maximum chains. For any edge at
/// rank r, F[r] <= edge <= R[r] componentwise. In row i, its rank must be
/// in [u,v]. Therefore its column lies in [F[u].b,R[v].b]. Intersect with
/// the real window and budget all spans before materializing any edges.
fn Analysis::corridor(
  self : Analysis,
  budget : Int32,
) -> (Array[Pair], Bool) raise AuditError {
  let { left, right, tolerance, offset, .. } = self
  let first = extreme_chain(self, false)
  let last = extreme_chain(self, true)
  let k = first.length()
  // Coincident envelopes force every rank. There are exactly k surviving
  // edges, so no path table, second edge list or cost comparison is needed.
  if first == last {
    return (first, true)
  }
  let mut u = 0
  let mut v = -1
  let mut total = 0L
  let spans = []
  scan_windows(left, right, tolerance, offset, fn(i, lo, hi) {
    while u < k && last[u].a < i {
      u += 1
    }
    while v + 1 < k && first[v + 1].a <= i {
      v += 1
    }
    if u <= v {
      let start = lo.max(first[u].b)
      let end = hi.min(last[v].b + 1)
      if start < end {
        total += (end - start).to_int64()
        spans.push((i, start, end))
      }
    }
  })
  if total > budget.to_int64() {
    raise Invalid(
      "精确裁剪后仍有 \{total} 个候选，超过 500000 条上限。请使用摘要模式或分段检查。",
    )
  }
  let edges = Array(capacity=total.to_int())
  for span in spans {
    let (i, lo, hi) = span
    let base = left[i].ns - offset
    for j = hi - 1; j >= lo; j = j - 1 {
      edges.push({ a: i, b: j, residual: right[j].ns - base, })
    }
  }
  (edges, false)
}

///|
fn Analysis::align(self : Analysis) -> Alignment raise AuditError {
  let (edges, unique) = self.corridor(MAX_EDGES)
  if unique {
    let k = edges.length()
    return {
      candidates: self.edges,
      examined: k,
      pairs: edges,
      stability: {
        forced_count: k,
        choices: Array::make(k, 1),
        alternative: [],
      },
    }
  }
  let (pairs, stability) = ordered(edges, self.right.length())
  { candidates: self.edges, examined: edges.length(), pairs, stability, }
}

///|
/// Maximize pair count, then minimize total absolute residual at the original
/// tolerance. Returns the exact alignment or an error if more than 500,000
/// candidates survive rank pruning. No nearest or greedy baseline is run.
pub fn Series::align(
  self : Series,
  tolerance_ns : Int64,
  offset_ns : Int64,
) -> Alignment raise AuditError {
  check_limits(tolerance_ns, offset_ns)
  preflight(self.left, self.right, tolerance_ns, offset_ns).align()
}

///|
/// Exact alignment only. Like analyze, with parameters in decimal ms and
/// the same source line numbers, but without the two baseline strategies.
pub fn analyze_exact(
  a : String,
  b : String,
  unit : String,
  tolerance : String,
  offset : String,
) -> String {
  let doc : Json = try {
    let request = prepare(a, b, unit, tolerance, offset)
    let result = request.align()
    let { left, right, tolerance, offset, .. } = request
    let zero = left[0].ns.min(right[0].ns + offset)
    {
      "version": "exact-1.0",
      "mode": "exact",
      "tolerance": Json(ms(tolerance)),
      "offset": Json(ms(offset)),
      "origin_ns": Json(zero.to_string()),
      "edges": Json(result.candidates.to_double()),
      "examined": Json(result.examined),
      "left": stamps_json(left, zero, 0L),
      "right": stamps_json(right, zero, offset),
      "optimal": metrics(result.pairs, right.length()),
      "stability": result.stability.json(),
    }
  } catch {
    Invalid(message) => { "error": Json(message) }
  }
  doc.stringify()
}
