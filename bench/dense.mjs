// Reproducible end-to-end benchmark of compiled MoonBit text -> summary.
// Measure parsing, computation, encoding and decoding, excluding fixtures,
// disk IO, rendering and the optional full-report replay. No speed thresholds.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import '../web/engine.js';

const epoch = 1_700_000_000_123_456_789n;
const series = (n, f) => Array.from({length:n}, (_, i) => String(epoch + BigInt(f(i)))).join('\n');
const ms = ns => (ns / 1e6).toFixed(6);
const stats = [];
function run(name, a, b, tolerance, expected) {
  const analyze = t => globalThis.pairScopeAnalyzeAuto(a, b, 'ns', ms(t), '0');
  const elapsed = [];
  let raw, r;
  for (let i=0; i<9; i++) {
    const start = performance.now();
    raw = analyze(tolerance);
    r = JSON.parse(raw);
    if (i>=2) elapsed.push(performance.now()-start);
    assert.equal(r.mode, 'summary');
    assert.deepEqual([r.edges, r.count, r.tight_ns, r.tight_edges, r.below_count],expected);
  }
  elapsed.sort((a,b) => a-b);
  const recovers = r.tight_edges <= r.limit;
  if (recovers) {
    const detail = JSON.parse(analyze(Number(r.tight_ns)));
    assert.deepEqual([detail.edges,detail.optimal.count],[r.tight_edges,r.count]);
  }
  stats.push({name, candidates:r.edges, pairs:r.count, tight_ns:r.tight_ns, tight_edges:r.tight_edges,
    recovers, bytes:Buffer.byteLength(raw), median_ms:Number(elapsed[3].toFixed(2))});
}

// Period 2 ns, lag 1 ns. At the tight window both neighbors qualify
// except at the end. One nanosecond lower no candidate survives.
const n=50_000, a=series(n,i=>2*i), b=series(n,i=>2*i+1);
run('distinct',a,b,100_000,[n*n,n,'1',2*n-1,0]);
// Skipping one B makes complete alignment impossible and exercises the
// unequal-length binary search, even with the same wide tolerance.
run('unequal',a,series(n-1,i=>2*i+1),100_000,[n*(n-1),n-1,'1',2*(n-1),0]);
// All timestamps coincide. Even a zero window cannot reduce density.
const same=series(n,()=>0);
run('equal',same,same,0,[n*n,n,'0',n*n,null]);
console.log(JSON.stringify({node:process.version,platform:process.platform,arch:process.arch,
  warmups:2,measured:7,stats},null,2));
