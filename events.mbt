///|
/// Per recording and event class, with references on the left. Unmatched
/// indices refer to the selected witness. Zero denominators yield None.
pub struct EventScore {
  alignment : Alignment
  tp : Int32
  fp : Int32
  missed : Array[Int32]
  contested : Array[Int32]
  outside : Array[Int32]
  precision : Double?
  recall : Double?
  f1 : Double?
  p50_signed : Int64?
  p95_absolute : Int64?
}

///|
fn ratio(n : Int32, d : Int32) -> Double? {
  if d == 0 {
    None
  } else {
    Some(n.to_double() / d.to_double())
  }
}

///|
/// A read-only scan identifies detections near a reference that lost an
/// assignment. Temporal proximity alone cannot prove a duplicate detection.
fn Analysis::score(self : Analysis) -> EventScore raise AuditError {
  let alignment = self.align()
  let { left, right, tolerance, offset, .. } = self
  let n = left.length()
  let m = right.length()
  let tp = alignment.pairs.length()
  let matched_a = Array::make(n, false)
  let matched_b = Array::make(m, false)
  let delays = []
  for p in alignment.pairs {
    matched_a[p.a] = true
    matched_b[p.b] = true
    delays.push(p.residual)
  }
  let missed = []
  for i, yes in matched_a {
    if !yes {
      missed.push(i)
    }
  }
  let contested = []
  let outside = []
  let mut lo = 0
  for j, x in right {
    if matched_b[j] {
      continue
    }
    let b = x.ns + offset
    while lo < n && left[lo].ns < b - tolerance {
      lo += 1
    }
    if lo < n && left[lo].ns <= b + tolerance {
      contested.push(j)
    } else {
      outside.push(j)
    }
  }
  // Nearest-rank quantiles, one-based ceil(q * count).
  delays.sort()
  let p50_signed = if tp == 0 { None } else { Some(delays[(tp - 1) / 2]) }
  for i, d in delays {
    delays[i] = d.abs()
  }
  delays.sort()
  let p95_absolute = if tp == 0 {
    None
  } else {
    Some(delays[(95 * tp - 1) / 100])
  }
  {
    alignment,
    tp,
    fp: m - tp,
    missed,
    contested,
    outside,
    precision: ratio(tp, m),
    recall: ratio(tp, n),
    f1: ratio(2 * tp, n + m),
    p50_signed,
    p95_absolute,
  }
}

///|
/// Evaluate a single pair of event lists. Empty recordings are valid here.
/// All numbers are in nanoseconds or consistent integer ticks. Use a separate
/// call per session, observed interval and label to prevent cross-matching.
pub fn evaluate_events(
  reference : Array[Int64],
  detections : Array[Int64],
  tolerance : Int64,
  offset : Int64,
) -> EventScore raise AuditError {
  check_limits(tolerance, offset)
  let a = if reference.is_empty() {
    []
  } else {
    checked_rows(reference, "参考事件")
  }
  let b = if detections.is_empty() {
    []
  } else {
    checked_rows(detections, "检测事件")
  }
  preflight(a, b, tolerance, offset).score()
}

///|
fn tick_limit(text : String, signed : Bool) -> Int64 raise AuditError {
  match decimal_ns(text.trim(), 0, signed) {
    Some(v) if v.abs() <= MAX_WINDOW => v
    _ =>
      raise Invalid(
        "tick 参数须为范围内的整数，容差不能为负。",
      )
  }
}

///|
fn optional_ratio(value : Double?) -> Json {
  match value {
    None => Json::null()
    Some(x) => Json(x)
  }
}

///|
fn optional_distance(value : Int64?) -> Json {
  match value {
    None => Json::null()
    Some(x) => Json(x.to_string())
  }
}

///|
/// CLI/browser format. Pair tuples use one-based *source* line numbers.
/// Raw timestamps, unparsed columns, paths and labels never appear here.
/// For tick input, every value including tolerance and offset is in ticks.
/// For time units, tolerance and offset are in ms and results are in ns.
pub fn score_events(
  reference : String,
  detections : String,
  unit : String,
  tolerance : String,
  offset : String,
) -> String {
  let result : Json = try {
    let ticks = unit == "tick"
    let scale = if ticks { "ns" } else { unit }
    let t = if ticks {
      tick_limit(tolerance, false)
    } else {
      window_value(tolerance, false)
    }
    let o = if ticks {
      tick_limit(offset, true)
    } else {
      window_value(offset, true)
    }
    let a = parse_rows(reference, scale, "参考事件", true)
    let b = parse_rows(detections, scale, "检测事件", true)
    let score = preflight(a, b, t, o).score()
    let path = score.alignment
    let st = path.stability
    let pairs : Array[Json] = []
    for k, p in path.pairs {
      pairs.push([
        Json(a[p.a].line),
        Json(b[p.b].line),
        Json(p.residual.to_string()),
        Json(st.choices[k]),
      ])
    }
    let distance_unit = if ticks { "tick" } else { "ns" }
    {
      "version": "events-1.0",
      "distance_unit": Json(distance_unit),
      "tolerance": Json(t.to_string()),
      "offset": Json(o.to_string()),
      "reference": Json(a.length()),
      "detections": Json(b.length()),
      "tp": Json(score.tp),
      "fp": Json(score.fp),
      "fn": Json(score.missed.length()),
      "precision": optional_ratio(score.precision),
      "recall": optional_ratio(score.recall),
      "f1": optional_ratio(score.f1),
      "p50_signed": optional_distance(score.p50_signed),
      "p95_absolute": optional_distance(score.p95_absolute),
      "forced_count": Json(st.forced_count),
      "pairs": Json::array(pairs),
      "missed": json_indices(score.missed.map(i => a[i].line)),
      "contested": json_indices(score.contested.map(j => b[j].line)),
      "outside": json_indices(score.outside.map(j => b[j].line)),
    }
  } catch {
    Invalid(message) => { "error": Json(message) }
  }
  result.stringify()
}
