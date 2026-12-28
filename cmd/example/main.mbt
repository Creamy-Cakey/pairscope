///|
fn main {
  try {
    let streams = @align.Series::from_ns([0L, 4000000L], [3000000L, 7000000L])
    let report = streams.compare(4000000L, 0L)
    println("Nearest B indices (zero-based)")
    for p in report.nearest {
      println(p.b)
    }
    println("Ordered pairs")
    for p in report.optimal {
      println("\{p.a} -> \{p.b}, delta = \{p.residual} ns")
    }
    println("Smallest window preserving both pairs")
    println(report.tight_ns)
    let stats = streams.summary(4000000L, 0L)
    println("Candidate counts at current and minimum tolerance")
    println(stats.candidates)
    println(stats.tight_edges)
    let ambiguous = @align.Series::from_ns([0L, 10L, 20L], [0L, 9L, 11L, 20L])
    let solution = ambiguous.align(1L, 0L)
    println(
      "Forced pairs: \{solution.stability.forced_count} of \{solution.pairs.length()}",
    )
    for rank, n in solution.stability.choices {
      println("Rank \{rank+1}: \{n} choice(s)")
    }
  } catch {
    @align.Invalid(reason) => println(reason)
  }
}
