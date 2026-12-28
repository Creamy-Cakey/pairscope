///|
fn ms(ns : Int64) -> Double {
  ns.to_double() / 1000000.0
}

///|
fn stamps_json(xs : Array[Stamp], origin : Int64, shift : Int64) -> Json {
  let out : Array[Json] = []
  for s in xs {
    out.push({
      "line": Json(s.line),
      "ns": Json(s.ns.to_string()),
      "ms": Json(ms(s.ns + shift - origin)),
    })
  }
  Json::array(out)
}

///|
fn metrics(pairs : Array[Pair], width : Int32) -> Json {
  let used = Array::make(width, false)
  let mut distinct = 0
  let mut total = 0L
  let mut peak = 0L
  let out : Array[Json] = []
  for p in pairs {
    if !used[p.b] {
      used[p.b] = true
      distinct += 1
    }
    total += p.residual.abs()
    peak = peak.max(p.residual.abs())
    out.push([Json(p.a), Json(p.b), Json(ms(p.residual))])
  }
  let n = pairs.length()
  let mean = if n == 0 { 0.0 } else { ms(total) / n.to_double() }
  {
    "pairs": Json::array(out),
    "count": Json(n),
    "distinct": Json(distinct),
    "reused": Json(n - distinct),
    "mean": Json(mean),
    "max": Json(ms(peak)),
    "total_ns": Json(total.to_string()),
  }
}

///|
fn curve_json(points : Array[(Int64, Int32)]) -> Json {
  let curve : Array[Json] = []
  for t in points {
    curve.push([Json(ms(t.0)), Json(t.1)])
  }
  Json::array(curve)
}

///|
fn Stability::json(self : Stability) -> Json {
  let alternative : Array[Json] = []
  for p in self.alternative {
    alternative.push([Json(p.a), Json(p.b), Json(ms(p.residual))])
  }
  {
    "forced_count": Json(self.forced_count),
    "choices": json_indices(self.choices),
    "alternative": Json::array(alternative),
  }
}

///|
/// Exact absolute timestamps and L1 totals use decimal strings in JSON.
/// Compute relative offsets as integers before converting to display units.
pub fn Report::json(self : Report) -> Json {
  let zero = self.left[0].ns.min(self.right[0].ns + self.offset)
  let w = self.right.length()
  {
    "version": "1.0",
    "tolerance": Json(ms(self.tolerance)),
    "offset": Json(ms(self.offset)),
    "origin_ns": Json(zero.to_string()),
    "edges": Json(self.candidates),
    "cover": {
      "a": json_indices(self.certificate.cover_a),
      "b": json_indices(self.certificate.cover_b),
    },
    "unmatched": {
      "outside": json_indices(self.certificate.outside),
      "contended": json_indices(self.certificate.contended),
    },
    "tight_ms": Json(ms(self.tight_ns)),
    "tight_ns": Json(self.tight_ns.to_string()),
    "left": stamps_json(self.left, zero, 0L),
    "right": stamps_json(self.right, zero, self.offset),
    "nearest": metrics(self.nearest, w),
    "greedy": metrics(self.greedy, w),
    "optimal": metrics(self.optimal, w),
    "stability": self.stability.json(),
    "curve": curve_json(self.curve),
  }
}

///|
/// Entry point shared by the local web application and the Node CLI.
pub fn analyze(
  a : String,
  b : String,
  unit : String,
  tolerance : String,
  offset : String,
) -> String {
  let doc : Json = audit(a, b, unit, tolerance, offset).json() catch {
    Invalid(message) => { "error": Json(message) }
  }
  doc.stringify()
}
