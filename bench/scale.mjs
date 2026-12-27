// Run with Node >=20 after building web/engine.js. No network or file fixtures.
// Only correctness is asserted. Timings cover MoonBit analysis + JSON encoding
// and decoding, excluding input generation, validation and any DOM rendering.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import '../web/engine.js';

const N = 50_000, M = 20_000;
const epoch = 1_700_000_000_000_000_000n;
const series = (n, f) => Array.from({ length: n }, (_, i) => String(f(i))).join('\n');
const stats = [];

function run(label, left, right, tolerance, shift, check) {
  const start = performance.now();
  const result = JSON.parse(globalThis.pairScopeAnalyze(left, right, 'ns', tolerance, shift));
  const time = Math.round(performance.now() - start);
  if (check instanceof RegExp) {
    assert.match(result.error ?? '', check, label);
  } else {
    assert.equal(result.error, undefined, label);
    check(result);
    assert.equal(Number(result.tight_ns) / 1e6, result.tight_ms, label);
    assert(result.tight_ms <= result.optimal.max && result.optimal.max <= result.tolerance, label);
    let lastT = -1, lastCount = 0;
    for (const [t, count] of result.curve) {
      assert(t > lastT && count >= lastCount && count <= Math.min(result.left.length, result.right.length));
      lastT = t;
      lastCount = count;
    }
    const atBudget = result.curve.find(([t]) => t === result.tolerance);
    assert.equal(atBudget?.[1], result.optimal.count, label);
  }
  stats.push({ scenario: label, edges: result.edges ?? 'rejected', elapsed_ms: time });
}

function verify(report, method, count, distinct, total, expectedLeft, expectedRight) {
  const metric = report[method];
  assert.deepEqual([metric.pairs.length, metric.count, metric.distinct, metric.reused, metric.total_ns],
    [count, count, distinct, count - distinct, String(total)], method);
  const offsetNs = BigInt(Math.round(report.offset * 1e6));
  for (let k = 0; k < metric.pairs.length; k++) {
    const [i, j, deltaMs] = metric.pairs[k];
    assert.equal(i, expectedLeft(k));
    assert.equal(j, expectedRight(k));
    const deltaNs = BigInt(report.right[j].ns) + offsetNs - BigInt(report.left[i].ns);
    assert.equal(Math.round(deltaMs * 1e6), Number(deltaNs));
  }
}

const id = i => i;
const methods = ['nearest', 'greedy', 'optimal'];
// ±1 ns at epoch scale, after applying a known +5 ms offset.
const clock = i => epoch + BigInt(i) * 100_000_000n;
run('epoch-1ns', series(N, clock),
  series(N, i => clock(i) - 5_000_000n + (i % 2 ? 1n : -1n)), '0.000001', '5', report => {
    assert.equal(report.edges, N);
    assert.equal(report.tight_ns, '1');
    assert.deepEqual(report.curve[0], [0, 0]);
    for (const method of methods) verify(report, method, N, N, N, id, id);
  });

// Each disjoint block contains [0,4] vs [3,7] ms. The unique full matching
// uses both diagonal edges while the cheapest single edge blocks both.
const block = i => BigInt(Math.floor(i / 2) * 100 + (i % 2) * 4) * 1_000_000n;
run('10k-conflicts', series(M, block), series(M, i => block(i) + 3_000_000n), '4', '0', report => {
  assert.equal(report.edges, 3 * M / 2);
  assert.equal(report.tight_ns, '3000000');
  verify(report, 'nearest', M, M / 2, M * 2_000_000, id, i => i - (i % 2));
  verify(report, 'greedy', M / 2, M / 2, M * 500_000, i => i * 2 + 1, i => i * 2);
  verify(report, 'optimal', M, M, M * 3_000_000, id, id);
});

// [0,5] vs [-4,1,10] ms after offset. L1 selects residuals [+1,+5],
// yet [-4,-4] permits the same cardinality at a tighter 4 ms threshold.
const grouped = offsets => i =>
  (Math.floor(i / offsets.length) * 100 + offsets[i % offsets.length]) * 1_000_000;
run('inverse-limit', series(M, grouped([0, 5])), series(3 * M / 2, grouped([0, 5, 14])),
  '6', '-4', report => {
    assert.equal(report.edges, 2 * M);
    assert.equal(report.tight_ns, '4000000');
    assert.equal(report.optimal.max, 5);
    const center = i => 3 * Math.floor(i / 2) + 1;
    verify(report, 'nearest', M, M / 2, M * 2_500_000, id, center);
    for (const method of ['greedy', 'optimal']) {
      verify(report, method, M, M, M * 3_000_000, id, i => center(i) + i % 2);
    }
  });

// Empty graph. A feasible match would be 1 ns beyond the requested tolerance.
run('no-candidates', series(M, clock), series(M, i => clock(i) + 1n), '0', '0', report => {
  assert.equal(report.edges, 0);
  assert.equal(report.tight_ns, '0');
  for (const method of methods) verify(report, method, 0, 0, 0, id, id);
});

// A one-day residual per pair, except for one 1 ns perturbation. This total
// cannot be represented exactly as a JS Number. The last input hits MAX_STAMP.
const day = 86_400_000_000_000n;
const huge = i => 9_000_000_000_000_000_000n - BigInt(N - 1 - i) * (2n * day + 1n);
run('large-exact-cost', series(N, huge), series(N, i => huge(i) - (i === 0 ? 1n : 0n)),
  '86400000', '86400000', report => {
    assert.equal(report.edges, N);
    assert.equal(report.tight_ns, String(day));
    for (const method of methods) verify(report, method, N, N, BigInt(N) * day - 1n, id, id);
  });

// 5,000 blocks × 10 × 10 = exactly 500,000 edges. Equal stamps on distinct
// source rows must remain independent. Nearest ties choose the first row.
const repeated = series(N, i => Math.floor(i / 10));
run('edge-cap', repeated, repeated, '0', '0', report => {
  assert.equal(report.edges, 500_000);
  assert.equal(report.tight_ns, '0');
  verify(report, 'nearest', N, N / 10, 0, id, i => i - (i % 10));
  verify(report, 'greedy', N, N, 0, id, id);
  verify(report, 'optimal', N, N, 0, id, id);
});

// 1,000 × 500 duplicate zeros + a single 1→1 edge. Padding cannot match.
run('edge-cap+1', series(M, i => i < 1000 ? 0 : i === 1000 ? 1 : 2),
  series(M, i => i < 500 ? 0 : i === 500 ? 1 : 3), '0', '0', /500000/);
const overflow = '0\n'.repeat(N + 1);
run('left-cap+1', overflow, '0', '0', '0', /左轨.*50000/);
run('right-cap+1', '0', overflow, '0', '0', /右轨.*50000/);

console.log(JSON.stringify({ node: process.version, passed: stats.length, stats }, null, 2));
