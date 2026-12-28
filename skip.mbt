///|
/// With k short rows and k+1 long rows, a full chain omits a single
/// long row s. Rank i uses long row i before the skip and i+1 after it.
/// Saturating the inner graph guarantees that every scenario has size k.
/// See docs/one-skip.md for the exchange argument and recurrence.
fn one_skip(
  part : Analysis,
  jitter : Int64,
  pairs : Array[Pair],
  start : Int32,
  end : Int32,
  a : Int32,
  b : Int32,
  wanted : Int32,
) -> (Array[Guard], Scenario?)? {
  let { left, right, offset, tolerance, .. } = part
  let n = left.length()
  let m = right.length()
  let k = n.min(m)
  if (n - m).abs() != 1 ||
    k == 0 ||
    end - start != k ||
    jitter > tolerance ||
    capacity(left, right, tolerance - jitter, offset) != k {
    return None
  }
  let flip = n > m
  let cost = fn(i : Int32, col : Int32) -> Int64 {
    if flip {
      (right[i].ns + offset - left[col].ns).abs()
    } else {
      (right[col].ns + offset - left[i].ns).abs()
    }
  }
  let possible = Array::make(k + 1, true)
  // Moving the skip earlier replaces one interval of diagonal edges
  // with shifted edges. In the chosen skip's most favourable world, the
  // rival pays upper and the incumbent lower on exactly that interval.
  // The reverse pass checks all later skips by exchanging the two roles.
  for reverse in [false, true] {
    let mut feasible = true
    let mut best = 0L
    for step in 0..<k {
      let i = if reverse { k - 1 - step } else { step }
      let cut = if reverse { i } else { i + 1 }
      if feasible {
        let lower = (cost(i, if reverse { i + 1 } else { i }) - jitter).max(0L)
        let upper = cost(i, if reverse { i } else { i + 1 }) + jitter
        if lower > tolerance {
          feasible = false
        } else if upper > tolerance {
          // No feasible competitor can cross this edge. Restart here.
          best = 0L
        } else {
          best = (best + (upper - lower)).min(0L)
        }
      }
      possible[cut] = possible[cut] && feasible && best == 0L
    }
  }
  let mut lo = k
  let mut hi = 0
  for s, possible_winner in possible {
    if possible_winner {
      lo = lo.min(s)
      hi = hi.max(s)
    }
  }
  // The nominal winner is always possible. A rank varies iff the two
  // extreme winning skips put it on opposite sides of the gap.
  let guards = Array::makei(k, i => {
    if i < lo || i >= hi {
      Fixed
    } else {
      Exchange
    }
  })
  let mut scenario : Scenario? = None
  if wanted >= start + lo && wanted < start + hi {
    let p = pairs[wanted]
    let col = if flip { p.a - a } else { p.b - b }
    let skip = if col == wanted - start { lo } else { hi }
    let path = Array::makei(k, i => {
      let j = if i < skip { i } else { i + 1 }
      if flip {
        (a + j, b + i)
      } else {
        (a + i, b + j)
      }
    })
    scenario = Some({ a: (a, a + n - 1), b: (b, b + m - 1), lower_on: path, })
  }
  Some((guards, scenario))
}
