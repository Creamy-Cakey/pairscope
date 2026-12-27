///|
/// A checkable upper bound on pair count. Every feasible edge meets at
/// least one marked endpoint. Its size equals the ordered solution's size.
/// Index lists use zero-based positions, not physical file lines.
pub struct Certificate {
  cover_a : Array[Int32]
  cover_b : Array[Int32]
  outside : Array[Int32]
  contended : Array[Int32]
}

///|
/// Compute alternating reachability starting at unused A records.
/// Edges are still grouped by A (the greedy pass later reorders them).
fn certify(
  n : Int32,
  m : Int32,
  edges : Array[Pair],
  optimal : Array[Pair],
) -> Certificate {
  let offsets = Array::make(n + 1, 0)
  for e in edges {
    offsets[e.a + 1] += 1
  }
  for i in 0..<n {
    offsets[i + 1] += offsets[i]
  }
  let owner = Array::make(m, -1)
  let used = Array::make(n, false)
  for p in optimal {
    used[p.a] = true
    owner[p.b] = p.a
  }
  let seen_a = Array::make(n, false)
  let seen_b = Array::make(m, false)
  let queue = []
  let outside = []
  let contended = []
  for i in 0..<n {
    if !used[i] {
      seen_a[i] = true
      if offsets[i] == offsets[i + 1] {
        outside.push(i)
      } else {
        contended.push(i)
        queue.push(i)
      }
    }
  }
  let mut head = 0
  while head < queue.length() {
    let i = queue[head]
    head += 1
    for k in offsets[i]..<offsets[i + 1] {
      let j = edges[k].b
      if !seen_b[j] {
        seen_b[j] = true
        let other = owner[j]
        // Every reachable B must already be taken in a maximum matching.
        // Its unique matched A has an alternating path from the seed.
        if other >= 0 && !seen_a[other] {
          seen_a[other] = true
          queue.push(other)
        }
      }
    }
  }
  let cover_a = []
  let cover_b = []
  for i in 0..<n {
    if !seen_a[i] {
      cover_a.push(i)
    }
  }
  for j in 0..<m {
    if seen_b[j] {
      cover_b.push(j)
    }
  }
  { cover_a, cover_b, outside, contended, }
}

///|
fn json_indices(values : Array[Int32]) -> Json {
  Json::array(values.map(fn(i) { Json(i) }))
}
