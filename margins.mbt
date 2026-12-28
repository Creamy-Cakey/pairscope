///|
/// A conservative classification for the specified relative timing error.
/// Only Fixed is a positive certificate. Other cases make no claim of change.
#derive(Eq, Debug)
pub(all) enum Guard {
  Fixed
  Exchange
  Capacity
  Budget
}

///|
/// One margin per chosen pair, in rank order. None means no other chain of
/// the same size can avoid that pair. A zero means an exact tie.
/// A requested witness is a complete minimum-cost avoiding chain.
pub struct Margins {
  pairs : Array[Pair]
  margins : Array[Int64?]
  guards : Array[Guard]
  decided : Array[Bool]
  scenario : Scenario?
  witness : Array[Pair]?
  total_ns : Int64
  examined : Int32
  candidates : Int64
}

///|
/// Keep ordered pairs proved invariant under the specified error model.
/// A margin floor is strict. An irreplaceable pair clears any finite floor.
/// Indices still refer to the original inputs.
pub fn Margins::stable_pairs(
  self : Margins,
  min_margin_ns? : Int64,
) -> Array[Pair] raise AuditError {
  if min_margin_ns is Some(v) && v < 0L {
    raise Invalid("替换代价门槛不能为负。")
  }
  let result = []
  for i, p in self.pairs {
    if self.guards[i] != Fixed {
      continue
    }
    if min_margin_ns is Some(v) && self.margins[i] is Some(m) && m <= v {
      continue
    }
    result.push(p)
  }
  result
}

///|
/// Ordinary prefix/suffix optima with no anchors. In the jitter proof a
/// shared edge resets the running cost to the safe reference prefix. It
/// ends the preceding excursion, so savings elsewhere cannot pay for a
/// locally worse detour. Reversing both the stream and columns preserves
/// the descending-within-row invariant used by the sparse Fenwick solver.
fn path_pass(
  edges : Array[Pair],
  width : Int32,
  reverse : Bool,
  anchors : Array[Int32],
  jitter : Int64,
) -> (Array[Chain], Int32) {
  let empty : Chain = { count: 0, cost: 0L, prev: 0, }
  let paths = Array::make(edges.length() + 1, empty)
  let tree = Array::make(width + 1, 0)
  let mut winner = 0
  let mut shared = 0
  let mut paid = 0L
  for x in 0..<edges.length() {
    let id = if reverse { edges.length() - x } else { x + 1 }
    let e = edges[id - 1]
    let j = if reverse { width - 1 - e.b } else { e.b }
    let d = e.residual.abs()
    if !anchors.is_empty() && anchors[e.a] == e.b {
      shared += 1
      paid += d + jitter
      paths[id] = { count: shared, cost: paid, prev: 0, }
    } else {
      let prev = query_path(paths, tree, j)
      let before = paths[prev]
      paths[id] = {
        count: before.count + 1,
        cost: before.cost + (d - jitter).max(0L),
        prev,
      }
    }
    put_path(paths, tree, j, id)
    winner = better(paths, winner, id)
  }
  (paths, winner)
}

///|
/// An edge on any maximum chain has a unique rank, determined by the
/// maximum prefix length. Banning the winner at r is therefore equivalent
/// to forcing any different edge at r. Compute all replacement costs in
/// two scans, retaining one backpointer per direction for reconstruction.
fn replacements(
  edges : Array[Pair],
  width : Int32,
  anchors : Array[Int32],
  baseline : Array[Pair],
  jitter : Int64,
  wanted : Int32,
) -> (Array[Pair], Array[Int64?], Array[Pair]?, Int64) {
  let (left, win) = path_pass(edges, width, false, anchors, jitter)
  let (right, _) = path_pass(edges, width, true, anchors, jitter)
  let chosen = if anchors.is_empty() {
    let out = []
    trace_path(left, edges, win, out)
    out.rev_in_place()
    out
  } else {
    baseline
  }
  let mut price = 0L
  for e in chosen {
    price += e.residual.abs() + jitter
  }
  let k = chosen.length()
  let gaps : Array[Int64?] = Array::make(k, None)
  let mut pivot = 0
  for i, e in edges {
    let f = left[i + 1]
    let b = right[i + 1]
    let r = f.count - 1
    if f.count + b.count - 1 != k || e == chosen[r] {
      continue
    }
    let extra = f.cost + (b.cost - (e.residual.abs() - jitter).max(0L)) - price
    if gaps[r] is Some(old) && old <= extra {
      continue
    }
    gaps[r] = Some(extra)
    if r == wanted {
      pivot = i + 1
    }
  }
  let witness = if pivot == 0 {
    None
  } else {
    let out = []
    trace_path(left, edges, pivot, out)
    out.rev_in_place()
    trace_path(right, edges, right[pivot].prev, out)
    Some(out)
  }
  (chosen, gaps, witness, price)
}

///|
/// Split using the outer graph. The sorted columns of two components are
/// disjoint and ordered, hence both objectives factor over components.
/// The tuple stores half-open A and B ranges.
fn outer_blocks(
  self : Analysis,
  wide : Int64,
) -> Array[(Int32, Int32, Int32, Int32)] {
  let blocks = []
  let mut a = -1
  let mut end = 0
  let mut b = 0
  let mut last = 0
  scan_windows(self.left, self.right, wide, self.offset, fn(i, lo, hi) {
    if a < 0 || lo >= last {
      if a >= 0 {
        blocks.push((a, end, b, last))
      }
      a = i
      b = lo
    }
    end = i + 1
    last = hi
  })
  if a >= 0 {
    blocks.push((a, end, b, last))
  }
  blocks
}

///|
/// The lower graph is always present, the upper graph contains any
/// realizable edge. Equal capacities pin every intermediate optimum to K.
/// A strictly positive excursion bound rules out every path avoiding the
/// rank, even under independent errors on all residuals.
fn guard_block(
  part : Analysis,
  jitter : Int64,
  budget : Int32,
) -> (Array[Guard], Array[Pair]) raise AuditError {
  let { left, right, offset, tolerance, .. } = part
  let narrow = tolerance - jitter
  let wide = tolerance + jitter
  let k = capacity(left, right, wide, offset)
  if capacity(left, right, narrow, offset) != k {
    return ([], [])
  }
  let (edges, unique) = preflight(left, right, wide, offset).corridor(budget)
  if unique {
    return (Array::make(k, Fixed), [])
  }
  let base = preflight(left, right, narrow, offset).align().pairs
  let anchors = Array::make(left.length(), -1)
  for e in base {
    anchors[e.a] = e.b
  }
  let (_, bounds, _, _) = replacements(
    edges,
    right.length(),
    anchors,
    base,
    jitter,
    -1,
  )
  let guards = bounds.map(g => {
    if g is Some(v) && v <= 0L {
      Exchange
    } else {
      Fixed
    }
  })
  (guards, edges)
}

///|
/// A bound that fails to certify does not establish instability. Construct
/// a feasible adverse world: penalize original pairs up to the inclusive
/// threshold and reward all other pairs. Keeping every outer edge feasible
/// means the same pruned corridor is valid. Ties count as counterexamples.
fn oppose(
  part : Analysis,
  outer : Array[Pair],
  jitter : Int64,
  pairs : Array[Pair],
  start : Int32,
  end : Int32,
  a : Int32,
  b : Int32,
  wanted : Int32,
  decided : Array[Bool],
) -> Scenario? {
  let cols = Array::make(part.left.length(), -1)
  for i in start..<end {
    cols[pairs[i].a - a] = pairs[i].b - b
  }
  let weights = outer.map(e => {
    let d = e.residual.abs()
    let cost = if cols[e.a] == e.b {
      (d + jitter).min(part.tolerance)
    } else {
      (d - jitter).max(0L)
    }
    Pair::{ a: e.a, b: e.b, residual: cost, }
  })
  let (best, gaps, alt, _) = replacements(
    weights,
    part.right.length(),
    [],
    [],
    0L,
    wanted - start,
  )
  let mut scenario : Scenario? = None
  for r, e in best {
    let i = start + r
    if decided[i] {
      continue
    }
    let same = e.a + a == pairs[i].a && e.b + b == pairs[i].b
    if same && gaps[r] != Some(0L) {
      continue
    }
    decided[i] = true
    if i == wanted {
      let path = if same { alt.unwrap() } else { best }
      scenario = Some({
        a: (a, a + part.left.length() - 1),
        b: (b, b + part.right.length() - 1),
        lower_on: path.map(p => (p.a + a, p.b + b)),
      })
    }
  }
  scenario
}

///|
fn certify_timing(
  self : Analysis,
  pairs : Array[Pair],
  margins : Array[Int64?],
  witness : Array[Pair]?,
  jitter : Int64,
  wanted : Int32,
) -> (Array[Guard], Array[Bool], Scenario?) {
  let result = Array::make(pairs.length(), Capacity)
  let decided = Array::make(pairs.length(), false)
  let mut scenario : Scenario? = None
  if jitter > self.tolerance {
    if wanted >= 0 {
      scenario = Some({
        a: (0, self.left.length() - 1),
        b: (0, self.right.length() - 1),
        lower_on: [],
      })
    }
    return (result, Array::make(pairs.length(), true), scenario)
  }
  let mut next = 0
  let mut budget = MAX_EDGES
  for block in outer_blocks(self, self.tolerance + jitter) {
    let (a, end, b, last) = block
    let start = next
    while next < pairs.length() && pairs[next].a < end {
      next += 1
    }
    if start == next {
      continue
    }
    let part = preflight(
      Array::makei(end - a, i => self.left[a + i]),
      Array::makei(last - b, i => self.right[b + i]),
      self.tolerance,
      self.offset,
    )
    if one_skip(part, jitter, pairs, start, next, a, b, wanted)
      is Some((states, example)) {
      for i in start..<next {
        result[i] = states[i - start]
        decided[i] = true
      }
      if example is Some(_) {
        scenario = example
      }
      continue
    }
    if exact_block(part, jitter) is Some((outer, avoid, variable)) {
      let mut pos = 0
      for i in start..<next {
        while outer[pos].a + a != pairs[i].a || outer[pos].b + b != pairs[i].b {
          pos += 1
        }
        let mask = avoid[pos]
        decided[i] = true
        result[i] = if mask < 0 {
          Fixed
        } else if variable {
          Capacity
        } else {
          Exchange
        }
        if i == wanted && mask >= 0 {
          let path = []
          for h, e in outer {
            if (mask & (1 << h)) != 0 {
              path.push((a + e.a, b + e.b))
            }
          }
          scenario = Some({ a: (a, end - 1), b: (b, last - 1), lower_on: path, })
        }
      }
      continue
    }
    if independent_choices(part, jitter, pairs, start, next, a, b)
      is Some(choices) {
      for i in start..<next {
        let other = choices[i - start]
        let p = pairs[i]
        decided[i] = true
        if other == (p.a, p.b) {
          result[i] = Fixed
        } else {
          result[i] = Exchange
          if i == wanted {
            let path = Array::makei(next - start, h => {
              let q = pairs[start + h]
              if start + h == i {
                other
              } else {
                (q.a, q.b)
              }
            })
            scenario = Some({
              a: (a, end - 1),
              b: (b, last - 1),
              lower_on: path,
            })
          }
        }
      }
      continue
    }
    let (status, band) = guard_block(part, jitter, budget) catch {
      Invalid(_) => (Array::make(next - start, Budget), [])
    }
    budget -= band.length()
    let mut unresolved = false
    for i in start..<next {
      if !status.is_empty() {
        result[i] = status[i - start]
      }
      if margins[i] == Some(0L) {
        result[i] = Exchange
        decided[i] = true
        if i == wanted {
          let path = witness.unwrap()
          scenario = Some({
            a: (a, end - 1),
            b: (b, last - 1),
            lower_on: Array::makei(next - start, h => {
              let q = path[start + h]
              (q.a, q.b)
            }),
          })
        }
      } else {
        decided[i] = result[i] == Fixed
        if !decided[i] {
          unresolved = true
        }
      }
    }
    if unresolved && !band.is_empty() {
      if oppose(part, band, jitter, pairs, start, next, a, b, wanted, decided)
        is Some(s) {
        scenario = Some(s)
      }
    }
  }
  (result, decided, scenario)
}

///|
fn Analysis::margins(
  self : Analysis,
  jitter : Int64,
  wanted : Int32,
) -> Margins raise AuditError {
  if jitter < 0L || jitter > MAX_WINDOW - self.tolerance {
    raise Invalid(
      "相对计时误差须非负，且与容差之和不能超过一天。",
    )
  }
  let (edges, unique) = self.corridor(MAX_EDGES)
  let (pairs, margins, witness, total_ns) = if unique {
    let mut cost = 0L
    for p in edges {
      cost += p.residual.abs()
    }
    (edges, Array::make(edges.length(), None), None, cost)
  } else {
    replacements(edges, self.right.length(), [], [], 0L, wanted)
  }
  if wanted < -1 || wanted >= pairs.length() {
    raise Invalid("复核名次超出配对范围。")
  }
  let (checks, decided, scenario) = if jitter == 0L {
    (
      margins.map(g => if g == Some(0L) { Exchange } else { Fixed }),
      Array::make(pairs.length(), true),
      None,
    )
  } else {
    certify_timing(self, pairs, margins, witness, jitter, wanted)
  }
  {
    pairs,
    margins,
    witness,
    total_ns,
    guards: checks,
    decided,
    scenario,
    examined: edges.length(),
    candidates: self.edges,
  }
}

///|
/// Nanosecond inputs. jitter_ns bounds the shift of a *relative* delay.
/// Keep row order fixed. Optional rank is zero-based in the typed API.
pub fn Series::margins(
  self : Series,
  tolerance_ns : Int64,
  offset_ns : Int64,
  jitter_ns : Int64,
  rank? : Int32,
) -> Margins raise AuditError {
  check_limits(tolerance_ns, offset_ns)
  if rank is Some(n) && n < 0 {
    raise Invalid("名次不能为负。")
  }
  preflight(self.left, self.right, tolerance_ns, offset_ns).margins(
    jitter_ns,
    rank.unwrap_or(-1),
  )
}

///|
/// One-based source lines and rank in the text interface. The last
/// argument is empty for the all-ranks report without an explicit witness.
pub fn analyze_margins(
  a : String,
  b : String,
  unit : String,
  tolerance : String,
  offset : String,
  jitter : String,
  rank : String,
) -> String {
  let doc : Json = try {
    let input = prepare(a, b, unit, tolerance, offset)
    let j = window_value(jitter, false)
    let wanted = if rank == "" {
      -1
    } else {
      guard decimal_ns(rank[:], 0, false) is Some(n) &&
        n > 0L &&
        n <= MAX_ROWS.to_int64() &&
        n.to_string() == rank else {
        raise Invalid("复核名次须为从 1 开始的正整数。")
      }
      n.to_int() - 1
    }
    let r = input.margins(j, wanted)
    let fields = fn(p : Pair) -> Array[Json] {
      [
        Json(input.left[p.a].line),
        Json(input.right[p.b].line),
        Json(p.residual.to_string()),
      ]
    }
    let rows : Array[Json] = []
    for i, p in r.pairs {
      let row = fields(p)
      row.push(optional_distance(r.margins[i]))
      rows.push(Json::array(row))
    }
    let witness = match r.witness {
      Some(path) => Json::array(path.map(p => Json::array(fields(p))))
      None => Json::null()
    }
    {
      "version": "margins-1.0",
      "unit": "ns",
      "tolerance_ns": Json(input.tolerance.to_string()),
      "offset_ns": Json(input.offset.to_string()),
      "jitter_ns": Json(j.to_string()),
      "total_ns": Json(r.total_ns.to_string()),
      "edges": Json(r.candidates.to_string()),
      "examined": Json(r.examined),
      "left_count": Json(input.left.length()),
      "right_count": Json(input.right.length()),
      "rows": Json::array(rows),
      "witness": witness,
      "rank": if wanted < 0 {
        Json::null()
      } else {
        Json(wanted + 1)
      },
      "certified": Json::array(r.guards.map(g => Json(g == Fixed))),
      "decided": Json::array(r.decided.map(g => Json(g))),
      "scenario": match r.scenario {
        None => Json::null()
        Some(s) => {
          let (a0, a1) = s.a
          let (b0, b1) = s.b
          {
            "a": [Json(input.left[a0].line), Json(input.left[a1].line)],
            "b": [Json(input.right[b0].line), Json(input.right[b1].line)],
            "lower_on": Json::array(
              s.lower_on.map(p => {
                let (u, v) = p
                Json::array([
                  Json(input.left[u].line),
                  Json(input.right[v].line),
                ])
              }),
            ),
          }
        }
      },
      "guard": Json::array(
        r.guards.map(g => {
          Json(
            match g {
              Fixed => "fixed"
              Exchange => "exchange"
              Capacity => "capacity"
              Budget => "budget"
            },
          )
        }),
      ),
    }
  } catch {
    Invalid(message) => { "error": Json(message) }
  }
  doc.stringify()
}
