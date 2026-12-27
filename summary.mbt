///|
/// Exact aggregate statistics. All windows are integer nanoseconds. The
/// threshold is the smallest tolerance retaining count pairs. below_count
/// is the capacity one nanosecond below that threshold, or None at zero.
pub struct Summary {
  left_count : Int32
  right_count : Int32
  offset : Int64
  tolerance : Int64
  candidates : Int64
  count : Int32
  tight_ns : Int64
  tight_edges : Int64
  below_count : Int32?
  curve : Array[(Int64, Int32)]
}

///|
fn Analysis::summary(self : Analysis) -> Summary {
  let { left, right, tolerance, offset, edges, } = self
  let count = capacity(left, right, tolerance, offset)
  let tight_ns = tight_limit(left, right, tolerance, offset, count)
  let tight_edges = if tight_ns == tolerance {
    edges
  } else {
    count_edges(left, right, tight_ns, offset)
  }
  let below_count = if tight_ns == 0L {
    None
  } else {
    Some(capacity(left, right, tight_ns - 1L, offset))
  }
  {
    left_count: left.length(),
    right_count: right.length(),
    tolerance,
    offset,
    candidates: edges,
    count,
    tight_ns,
    tight_edges,
    below_count,
    curve: sweep(left, right, tolerance, offset),
  }
}

///|
/// Edge counts are bounded by 50,000² and exactly representable in JSON
/// numbers. No timestamp arrays, assignments or identities are included.
pub fn Summary::json(self : Summary) -> Json {
  {
    "version": "summary-1.0",
    "mode": "summary",
    "edges": Json(self.candidates.to_double()),
    "limit": Json(MAX_EDGES),
    "left_count": Json(self.left_count),
    "right_count": Json(self.right_count),
    "count": Json(self.count),
    "tolerance": Json(ms(self.tolerance)),
    "offset": Json(ms(self.offset)),
    "tight_ns": Json(self.tight_ns.to_string()),
    "tight_ms": Json(ms(self.tight_ns)),
    "tight_edges": Json(self.tight_edges.to_double()),
    "below_count": match self.below_count {
      Some(n) => Json(n)
      None => Json::null()
    },
    "curve": curve_json(self.curve),
  }
}

///|
/// Same arguments, validation and full JSON as analyze. Only excessive
/// candidate density selects the summary-1.0 schema instead of an error.
pub fn analyze_auto(
  a : String,
  b : String,
  unit : String,
  tolerance : String,
  offset : String,
) -> String {
  let doc : Json = try {
    let request = prepare(a, b, unit, tolerance, offset)
    if request.edges > MAX_EDGES.to_int64() {
      request.summary().json()
    } else {
      request.report().json()
    }
  } catch {
    Invalid(message) => { "error": Json(message) }
  }
  doc.stringify()
}
