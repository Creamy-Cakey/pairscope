// Run after node tools/build.mjs. Fixtures and reference answers are local.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../web/engine.js';

const strict = globalThis.pairScopeAnalyze;
const auto = globalThis.pairScopeAnalyzeAuto;
assert.equal(typeof auto, 'function', 'rebuild web/engine.js with node tools/build.mjs');

function summary(...args) {
  const r = JSON.parse(auto(...args));
  assert.equal(r.error, undefined);
  assert.equal(r.mode, 'summary');
  assert.equal(r.version, 'summary-1.0');
  assert.equal(r.limit, 500_000);
  assert.ok(Number.isSafeInteger(r.edges) && r.edges > r.limit);
  assert.equal(r.tolerance, Number(args[3]));
  assert.equal(r.offset, Number(args[4]));
  assert.equal(r.tight_ms, Number(r.tight_ns) / 1e6);
  assert.equal(r.curve[0][0], 0);
  for (let i = 1; i < r.curve.length; i++) {
    assert.ok(r.curve[i][0] > r.curve[i - 1][0]);
    assert.ok(r.curve[i][1] >= r.curve[i - 1][1]);
  }
  assert.equal(r.curve.find(([t]) => t === r.tolerance)?.[1], r.count);
  for (const key of ['left', 'right', 'nearest', 'greedy', 'optimal', 'cover', 'unmatched']) {
    assert.ok(!(key in r), 'summary must not imply that a full report exists: ' + key);
  }
  return r;
}

test('500,000 candidates retain full detail; one more switches only auto mode', () => {
  const a = '0\n'.repeat(1000), b = '0\n'.repeat(500);
  const full = JSON.parse(auto(a, b, 'ns', '0', '0'));
  assert.equal(full.edges, 500_000);
  assert.equal(full.optimal.pairs.length, 500);
  assert.equal(full.nearest.reused, 999);
  const args = [a + '1', b + '1', 'ns', '0', '0'];
  assert.match(JSON.parse(strict(...args)).error, /500000/);
  const r = summary(...args);
  assert.deepEqual([r.left_count, r.right_count, r.edges, r.count], [1001, 501, 500_001, 501]);
  assert.deepEqual([r.tight_ns, r.tight_edges, r.below_count], ['0', 500_001, null]);
});

test('50k × 50k exceeds signed Int32; both stamps and positive offset hit their limits', () => {
  const input = '9000000000000000000\n'.repeat(50_000);
  const r = summary(input, input, 'ns', '86400000', '86400000');
  assert.deepEqual([r.left_count, r.right_count, r.count], [50_000, 50_000, 50_000]);
  assert.equal(r.edges, 2_500_000_000);
  assert.equal(r.tight_edges, r.edges);
  assert.equal(r.tight_ns, '86400000000000');
  assert.equal(r.below_count, 0);
});

// After -145 ns, two lists of entirely distinct epoch stamps interleave.
function interleaved(n) {
  const epoch = 1_700_000_000_123_456_789n;
  const rows = d => Array.from({ length: n }, (_, i) => epoch + BigInt(2 * i + d)).join('\n');
  return [rows(0), rows(146)];
}

test('50k distinct stamps per stream: 2.5 billion candidates collapse to 99,999 at 1 ns', () => {
  const r = summary(...interleaved(50_000), 'ns', '0.1', '-0.000145');
  assert.deepEqual([r.edges, r.count, r.below_count], [2_500_000_000, 50_000, 0]);
  assert.deepEqual([r.tight_ns, r.tight_edges], ['1', 99_999]);
});

test('shrinking the window recovers a full report without dropping any pairs', () => {
  const [a, b] = interleaved(1000);
  // At 600 ns, indices satisfy -300 <= j-i <= 299.
  const r = summary(a, b, 'ns', '0.000600', '-0.000145');
  assert.deepEqual([r.edges, r.count, r.tight_ns, r.below_count], [510_000, 1000, '1', 0]);
  assert.equal(r.tight_edges, 1999);
  const tight = [a, b, 'ns', r.tight_ms.toFixed(6), '-0.000145'];
  const full = JSON.parse(auto(...tight));
  assert.deepEqual(full, JSON.parse(strict(...tight)));
  assert.equal(full.edges, r.tight_edges);
  assert.equal(full.optimal.count, r.count);
});

// Replicate each timestamp k times to turn tiny inputs into dense cases.
// Each base edge expands to k² edges and each matching to k times its size.
// Conversely, taking every kth pair starting at the first in any ordered
// matching leaves distinct base indices, so that factor k is exact.
function checkReplicas(a, b, tolerance, offset) {
  const k = 710;
  const csv = xs => 'timestamp,label\r\n# capture\r\n' +
    xs.map(x => (x + ',sample\r\n').repeat(k)).join('');
  const ms = ns => (Number(ns) / 1e6).toFixed(6);
  const r = summary(csv(a), csv(b), 'ns', ms(tolerance), ms(offset));
  assert.deepEqual([r.left_count, r.right_count], [a.length * k, b.length * k]);

  // Enumerate residuals, then solve the small ordered matching by prefix DP.
  // No sliding windows, earliest-head matching or binary search in the oracle.
  const cost = a.map(x => b.map(y => {
    const d = y + offset - x;
    return d < 0n ? -d : d;
  }));
  const costs = cost.flat();
  const edges = t => costs.filter(d => d <= t).length * k * k;
  function count(t) {
    const dp = Array.from({ length: a.length + 1 }, () => Array(b.length + 1).fill(0));
    for (const [i, row] of cost.entries()) for (const [j, d] of row.entries()) {
      dp[i + 1][j + 1] = Math.max(dp[i][j + 1], dp[i + 1][j], d <= t ? dp[i][j] + 1 : 0);
    }
    return dp[a.length][b.length] * k;
  }
  const target = count(tolerance);
  const tight = costs.filter(d => count(d) === target).reduce((x, y) => x < y ? x : y);
  assert.equal(r.count, target);
  assert.equal(r.edges, edges(tolerance));
  assert.equal(r.tight_ns, String(tight));
  assert.equal(r.tight_edges, edges(tight));
  assert.equal(r.below_count, tight === 0n ? null : count(tight - 1n));
  for (const [t, n] of r.curve) assert.equal(n, count(BigInt(Math.round(t * 1e6))));
}

test('independent reference covers asymmetric streams, duplicate clusters and both offset signs', () => {
  checkReplicas([0n, 5n], [0n, 5n, 14n], 6n, -4n);
  checkReplicas([1n, 4n, 5n, 9n, 9n, 24n], [0n, 0n, 4n, 10n], 5n, 2n);
  checkReplicas([3n, 5n, 5n, 7n], [4n, 6n, 6n, 8n], 1n, -1n);
});

test('dense prefixes do not mask input errors or change strict validation', () => {
  const a = '1\n'.repeat(1000), b = '1\n'.repeat(501);
  for (const args of [
    [a + '0', b, 'ns', '0', '0'],
    [a, b + 'bad', 'ns', '0', '0'],
    [a, b, 'ns', '0.0000001', '0'],
    [a, b, 'ns', '1', '-86400000.000001'],
    [a, '1\n'.repeat(50_001), 'ns', '1', '0'],
  ]) {
    const r = JSON.parse(auto(...args));
    assert.ok(r.error);
    assert.deepEqual(r, JSON.parse(strict(...args)));
  }
});
