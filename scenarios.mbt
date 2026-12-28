///|
/// Inclusive zero-based ranges of an isolated block. Reduce the absolute
/// residual of every lower_on pair by J (floor at zero), increase the
/// rest inside the rectangle by J, leave all other pairs unchanged.
/// The named path is optimal inside the block and excludes the target.
/// The model allows independent edge errors, not necessarily realizable
/// as a single set of physical clock readings.
pub struct Scenario {
  a : (Int32, Int32)
  b : (Int32, Int32)
  lower_on : Array[(Int32, Int32)]
}

///|
/// Enumerate chains only inside a small outer component. Include the
/// empty chain and shorter chains; the optimum length itself may change.
/// A prefix of an enumeration can disprove stability but never prove it.
/// Abort the entire attempt on exceeding either limit.
fn small_chains(edges : Array[Pair], minimum : Int32) -> Array[Int32]? {
  // Skip prefixes that cannot even reach the guaranteed inner count.
  // Each visited prefix has a leaf, bounding work before the cap.
  let h = edges.length()
  let tail = Array::make(h, 1)
  for i = h - 1; i >= 0; i = i - 1 {
    for j in (i + 1)..<h {
      if edges[j].b > edges[i].b {
        tail[i] = tail[i].max(tail[j] + 1)
      }
    }
  }
  let masks = []
  fn walk(start : Int32, col : Int32, mask : Int32, need : Int32) -> Bool {
    if need <= 0 {
      if masks.length() >= 128 {
        return false
      }
      masks.push(mask)
    }
    for i in start..<h {
      if edges[i].b > col && tail[i] >= need {
        if !walk(i + 1, edges[i].b, mask | (1 << i), need - 1) {
          return false
        }
      }
    }
    true
  }
  if walk(0, -1, 0, minimum) {
    Some(masks)
  } else {
    None
  }
}

///|
/// Test Y only in the scenario most favorable to Y. Shared costs cancel
/// in every comparison, and a competitor feasible here was feasible in
/// any world in which Y won. A quadratic chain DP suffices on this
/// tiny graph. Reverse column order within a row prevents reusing a row.
fn possible_winner(
  edges : Array[Pair],
  mask : Int32,
  t : Int64,
  j : Int64,
) -> Bool {
  let mut n = 0
  let mut cost = 0L
  let counts = Array::make(edges.length(), 0)
  let prices = Array::make(edges.length(), 0L)
  let mut goal = 0L
  for i, e in edges {
    let picked = (mask & (1 << i)) != 0
    let d = if picked {
      (e.residual.abs() - j).max(0L)
    } else {
      e.residual.abs() + j
    }
    if d > t {
      continue
    }
    if picked {
      goal += d
    }
    let mut length = 1
    let mut price = d
    for h in 0..<i {
      if edges[h].b < e.b && counts[h] > 0 {
        if counts[h] + 1 > length ||
          (counts[h] + 1 == length && prices[h] + d < price) {
          length = counts[h] + 1
          price = prices[h] + d
        }
      }
    }
    counts[i] = length
    prices[i] = price
    if length > n || (length == n && price < cost) {
      n = length
      cost = price
    }
  }
  n == mask.popcnt() && cost == goal
}

///|
/// Report the intersection of every possible optimum, and a concrete
/// avoiding optimum per variable edge encoded as a local bit mask.
fn exact_block(
  part : Analysis,
  jitter : Int64,
) -> (Array[Pair], Array[Int32], Bool)? {
  let { left, right, offset, tolerance, .. } = part
  let wide = preflight(left, right, tolerance + jitter, offset)
  let lower = capacity(left, right, tolerance - jitter, offset)
  let upper = capacity(left, right, tolerance + jitter, offset)
  if upper > 30 {
    return None
  }
  let edges : Array[Pair] = if wide.edges <= 30L {
    let all = []
    scan_windows(left, right, tolerance + jitter, offset, fn(i, lo, hi) {
      for c = hi - 1; c >= lo; c = c - 1 {
        all.push(Pair::{
          a: i,
          b: c,
          residual: right[c].ns + offset - left[i].ns,
        })
      }
    })
    all
  } else if lower == upper {
    // Every possible winner and every rival capable of beating it has
    // the same length, so pruning is valid in every extreme scenario.
    let (band, _) = wide.corridor(30) catch { Invalid(_) => return None }
    band
  } else {
    return None
  }
  guard small_chains(edges, lower) is Some(masks) else { return None }
  let avoid = Array::make(edges.length(), -1)
  for mask in masks {
    if possible_winner(edges, mask, tolerance, jitter) {
      for i in 0..<edges.length() {
        if avoid[i] < 0 && (mask & (1 << i)) == 0 {
          avoid[i] = mask
        }
      }
    }
  }
  Some((edges, avoid, lower != upper))
}

///|
fn cut_before(track : Array[Stamp], limit : Int64) -> Int32 {
  let mut lo = 0
  let mut hi = track.length()
  while lo < hi {
    let mid = (lo + hi) / 2
    if track[mid].ns < limit {
      lo = mid + 1
    } else {
      hi = mid
    }
  }
  lo
}

///|
/// If the smaller side is saturated and all possible per-row minimizers
/// remain in disjoint ordered column intervals, every row can attain its
/// minimum simultaneously. A runner-up within 2J can tie or win when its
/// cost is lowered and the original is raised. Test both orientations
/// without expanding the entire outer graph.
fn independent_choices(
  part : Analysis,
  jitter : Int64,
  pairs : Array[Pair],
  start : Int32,
  end : Int32,
  a : Int32,
  b : Int32,
) -> Array[(Int32, Int32)]? {
  let flip = part.left.length() > part.right.length()
  let columns = if flip { part.left } else { part.right }
  if end - start != part.left.length().min(part.right.length()) {
    return None
  }
  let mut after = 0
  let choices = []
  for r in start..<end {
    let p = pairs[r]
    let d = p.residual.abs()
    if d + jitter > part.tolerance {
      return None
    }
    let center = if flip {
      part.right[p.b - b].ns + part.offset
    } else {
      part.left[p.a - a].ns - part.offset
    }
    let reach = d + 2L * jitter
    let lo = cut_before(columns, center - reach)
    let hi = cut_before(columns, center + reach + 1L)
    if lo < after {
      return None
    }
    after = hi
    let col = if flip { p.a - a } else { p.b - b }
    let other = if lo != col { lo } else { hi - 1 }
    choices.push(if flip { (other + a, p.b) } else { (p.a, other + b) })
  }
  Some(choices)
}
