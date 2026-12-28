///|
/// All nonempty sorted streams of length 1..3 on the grid {0, 1, 2} ns.
fn tiny_streams() -> Array[Array[Int64]] {
  let streams = []
  for i in 0..<3 {
    let a = i.to_int64()
    streams.push([a])
    for j in i..<3 {
      let b = j.to_int64()
      streams.push([a, b])
      for k in j..<3 {
        streams.push([a, b, k.to_int64()])
      }
    }
  }
  streams
}

///|
priv struct Score {
  count : Int32
  cost : Int64
  peak : Int64
  indices : Array[(Int32, Int32)]
}

///|
/// Each prefix is a valid matching in its own right, including the empty
/// prefix. Try every next pair of indices with no pruning or optimization.
fn all_scores(
  a : Array[Int64],
  b : Array[Int64],
  shift : Int64,
) -> Array[Score] {
  let scores = []
  fn visit(i0 : Int32, j0 : Int32, s : Score) -> Unit {
    scores.push(s)
    for i in i0..<a.length() {
      for j in j0..<b.length() {
        let error = (b[j] + shift - a[i]).abs()
        let indices = s.indices.copy()
        indices.push((i, j))
        visit(i + 1, j + 1, {
          count: s.count + 1,
          cost: s.cost + error,
          peak: s.peak.max(error),
          indices,
        })
      }
    }
  }
  visit(0, 0, { count: 0, cost: 0L, peak: 0L, indices: [], })
  scores
}

///|
fn least_window(scores : Array[Score], target : Int32) -> Int64? {
  let mut best = None
  for s in scores {
    if s.count >= target {
      best = match best {
        None => Some(s.peak)
        Some(t) => Some(s.peak.min(t))
      }
    }
  }
  best
}

///|
/// 19² stream pairs × 3 offsets × (4 windows + 5 target counts).
test "all tiny streams: 4332 assignments and 5415 minimum windows" {
  let streams = tiny_streams()
  assert_eq(streams.length(), 19)
  for a in streams {
    for b in streams {
      let series = @pairscope.Series::from_ns(a, b)
      for shift in [-1L, 0L, 1L] {
        let scores = all_scores(a, b, shift)
        for target in 0..<5 {
          assert_eq(
            series.tolerance_for(target, shift),
            least_window(scores, target),
          )
        }
        for t in [0L, 1L, 2L, 3L] {
          let mut best = scores[0]
          for s in scores {
            if s.peak <= t &&
              (
                s.count > best.count ||
                (s.count == best.count && s.cost < best.cost)
              ) {
              best = s
            }
          }
          assert_eq(series.count_within(t, shift), best.count)
          let report = series.compare(t, shift)
          assert_eq(report.optimal.length(), best.count)
          assert_eq(Some(report.tight_ns), least_window(scores, best.count))
          // Every feasible edge appears once as a one-pair assignment.
          // Check both summary windows and the count just below threshold
          // against exhaustive scores, independently of the sliding scan.
          let summary = series.summary(t, shift)
          let mut edges = 0L
          let mut tight_edges = 0L
          let mut below = 0
          for s in scores {
            if s.count == 1 && s.peak <= t {
              edges += 1L
            }
            if s.count == 1 && s.peak <= report.tight_ns {
              tight_edges += 1L
            }
            if s.peak < report.tight_ns {
              below = below.max(s.count)
            }
          }
          assert_eq(summary.candidates, edges)
          assert_eq(summary.count, best.count)
          assert_eq(summary.tight_ns, report.tight_ns)
          assert_eq(summary.tight_edges, tight_edges)
          assert_eq(
            summary.below_count,
            if report.tight_ns == 0L {
              None
            } else {
              Some(below)
            },
          )
          assert_eq(summary.curve, report.curve)
          // Check the upper bound against all feasible pairs, even those
          // absent from the returned assignment.
          let c = report.certificate
          assert_eq(c.cover_a.length() + c.cover_b.length(), best.count)
          for i, left in a {
            for j, right in b {
              if (right + shift - left).abs() <= t {
                assert_true(c.cover_a.contains(i) || c.cover_b.contains(j))
              }
            }
          }
          // Accept ties, but validate the actual indices and signed residuals.
          let mut prev_a = -1
          let mut prev_b = -1
          let mut cost = 0L
          for p in report.optimal {
            assert_true(p.a > prev_a && p.b > prev_b)
            assert_eq(p.residual, b[p.b] + shift - a[p.a])
            assert_true(p.residual.abs() <= t)
            cost += p.residual.abs()
            prev_a = p.a
            prev_b = p.b
          }
          assert_eq(cost, best.cost)
          // No dynamic program in this oracle. Enumerate every tied optimum
          // by its sample indices, not just by its timestamps or its score.
          let exact = series.align(t, shift)
          assert_eq(exact.candidates, edges)
          assert_eq(exact.pairs, report.optimal)
          let stab = exact.stability
          assert_eq(stab.choices, report.stability.choices)
          assert_eq(stab.alternative, report.stability.alternative)
          let options : Array[Array[(Int32, Int32)]] = Array::makei(
            best.count,
            _ => [],
          )
          let mut ties = 0
          let mut found = false
          let witness = stab.alternative.map(p => (p.a, p.b))
          for s in scores {
            if s.peak <= t && s.count == best.count && s.cost == best.cost {
              ties += 1
              if witness == s.indices {
                found = true
              }
              for r, pair in s.indices {
                if !options[r].contains(pair) {
                  options[r].push(pair)
                }
              }
            }
          }
          let counts = options.map(o => o.length())
          assert_eq(stab.choices, counts)
          assert_eq(stab.forced_count, counts.filter(c => c == 1).length())
          assert_eq(stab.forced_count, report.stability.forced_count)
          if ties == 1 {
            assert_true(witness.is_empty())
          } else {
            assert_true(found && stab.alternative != exact.pairs)
            for p in stab.alternative {
              assert_eq(p.residual, b[p.b] + shift - a[p.a])
            }
          }
        }
      }
    }
  }
}
