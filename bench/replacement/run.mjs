// Compare one all-ranks report with individually forbidding each winning
// edge. No packages, I/O, source compilation or time-based pass conditions.
import assert from 'node:assert/strict'
import { cpus } from 'node:os'
import { performance } from 'node:perf_hooks'
import '../../web/engine.js'

const quick = process.argv[2] === '--quick'
assert(process.argv.length === (quick ? 3 : 2), 'Use node bench/replacement/run.mjs [--quick]')
assert.equal(typeof globalThis.pairScopeMargins, 'function', 'Run node tools/build.mjs first')
const warmups = quick ? 0 : 2
const rounds = quick ? 1 : 5
const preheat = quick ? 0 : 10
const result = { node:process.version, platform:process.platform, arch:process.arch,
  cpu:cpus()[0].model.trim(), preheat, warmups, rounds, comparison:[], scale:[] }

// Each row has exactly two choices. B has one spare event. The first
// half prefers column i, the rest column i+1. A full-length alternative
// moves the single skipped B, so a ban can change half of the entire chain.
function interleaved(n) {
  const mid = n >> 1
  const b = Array.from({length:n+1}, (_, i) => 10*i)
  const a = b.slice(0,n).map((t,i) => t + (i<mid ? 1 : 6) + ((3*i+1) % 4))
  return {a, b, t:9}
}

// The baseline receives numeric inputs. Build its candidate graph only
// once per batch. It can even reuse the exact list of bans from PairScope.
// Rows are committed together after all their queries, no shared code
// with the solver. P is larger than the cost of any feasible chain.
// Maximizing matches*P-cost implements the lexicographic objective here.
function baseline({a,b,t}, rows) {
  const P = Math.min(a.length,b.length)*t + 1
  assert(Number.isSafeInteger(P*Math.min(a.length,b.length)))
  const lower = new Int32Array(a.length)
  const upper = new Int32Array(a.length)
  const start = new Int32Array(a.length)
  const gain = []
  for (let i=0, lo=0, hi=0; i<a.length; i++) {
    while (lo<b.length && b[lo]<a[i]-t) lo++
    hi = Math.max(lo,hi)
    while (hi<b.length && b[hi]<=a[i]+t) hi++
    lower[i]=lo
    upper[i]=hi
    start[i]=gain.length
    for (let j=lo; j<hi; j++) gain.push(P-Math.abs(b[j]-a[i]))
  }
  const tree = new Float64Array(b.length+1)
  const pending = new Float64Array(b.length)
  function solve(banA,banB) {
    tree.fill(0)
    let best=0
    for (let i=0; i<a.length; i++) {
      const lo=lower[i], hi=upper[i], base=start[i]-lo
      for (let j=lo; j<hi; j++) {
        if (banA===i && banB===j) { pending[j]=0; continue }
        let s=0
        for (let z=j; z>0; z-=z&-z) if (s<tree[z]) s=tree[z]
        pending[j]=s+gain[base+j]
      }
      for (let j=lo; j<hi; j++) {
        const score=pending[j]
        if (score>best) best=score
        for (let z=j+1; z<tree.length; z+=z&-z) if (score>tree[z]) tree[z]=score
      }
    }
    return best
  }
  const best=solve(-1,-1)
  const k=Math.ceil(best/P)
  return {
    edges:gain.length, k, total:k*P-best,
    gaps:rows.map(([i,j]) => {
      const s=solve(i-1,j-1)
      return Math.ceil(s/P)===k ? String(best-s) : null
    })
  }
}

function prepare({a,b,t},rank='') {
  const x=a.join('\n'), y=b.join('\n')
  assert(t>=0 && t<1000000)
  const tol='0.'+String(t).padStart(6,'0')
  return () => JSON.parse(globalThis.pairScopeMargins(x,y,'ns',tol,'0','0',rank))
}

function verifyChain({a,b,t},rows) {
  let lastA=0, lastB=0, cost=0
  for (const [i,j,d] of rows) {
    assert(i>lastA && j>lastB && i<=a.length && j<=b.length)
    const delta=b[j-1]-a[i-1]
    assert(Math.abs(delta)<=t)
    assert.equal(d,String(delta))
    cost+=Math.abs(delta)
    lastA=i
    lastB=j
  }
  return cost
}

function verify(input,r) {
  assert(!r.error,r.error)
  assert.equal(verifyChain(input,r.rows),Number(r.total_ns))
  assert.equal(r.rows.length,r.certified.length)
  for (let i=0; i<r.rows.length; i++)
    assert.equal(r.certified[i], r.rows[i][3]!=='0')
  if (r.rank!==null) {
    assert.equal(r.witness.length,r.rows.length)
    const [a,b,,g]=r.rows[r.rank-1]
    assert(g!==null)
    assert(!r.witness.some(([i,j]) => i===a && j===b))
    assert.equal(verifyChain(input,r.witness),Number(r.total_ns)+Number(g))
  }
}

function compare(r,v) {
  assert.equal(v.k,r.rows.length)
  assert.equal(String(v.total),r.total_ns)
  assert.equal(String(v.edges),r.edges)
  assert.deepEqual(v.gaps,r.rows.map(row => row[3]))
}

// Independent O(n) formula, including scales where a rerun for every
// pair would be too costly. Moving the skipped B by another rank always
// has a strictly positive marginal cost on this particular family.
function verifySplit(input,r) {
  const n=input.a.length, mid=n>>1
  assert.equal(r.rows.length,n)
  assert.equal(r.edges,String(2*n))
  for (const step of [-1,1]) {
    let delta=0
    for (let i=step<0 ? mid-1 : mid; i>=0 && i<n; i+=step) {
      const shift=input.a[i]-input.b[i]
      delta+=Math.abs(10-2*shift)
      const [a,b,,g]=r.rows[i]
      assert.equal(a,i+1)
      assert.equal(b,i+(step<0 ? 1 : 2))
      assert.equal(g,String(delta))
    }
  }
}

function time(run,check) {
  const ms=[]
  let last
  for (let i=-warmups; i<rounds; i++) {
    const before=performance.now()
    last=run()
    const elapsed=performance.now()-before
    check(last)
    if (i>=0) ms.push(elapsed)
  }
  const median=ms.slice().sort((a,b)=>a-b)[rounds>>1]
  return {last,median,ms:ms.map(x=>+x.toFixed(3))}
}

// Non-unique solutions, irreplaceable pairs and off-diagonal optima.
for (const input of [
  {a:[0,0,30,50],b:[0,0,0,30,60],t:1},
  {a:[0,4,27,31],b:[3,7,28],t:4},
  {a:[0,1,2],b:[9,10],t:0}
]) {
  const r=prepare(input)()
  verify(input,r)
  compare(r,baseline(input,r.rows))
}

// Trigger hot paths in both implementations before timing small cases.
const seed=interleaved(512)
const seedRun=prepare(seed)
for (let i=0; i<preheat; i++) {
  const r=seedRun()
  verify(seed,r)
  verifySplit(seed,r)
  compare(r,baseline(seed,r.rows))
}

for (const n of quick ? [32,128] : [128,256,512,1024,2048]) {
  const input=interleaved(n)
  const all=time(prepare(input),r=>{verify(input,r);verifySplit(input,r)})
  const reference=time(()=>baseline(input,all.last.rows),v=>compare(all.last,v))
  result.comparison.push({n,edges:2*n,reruns:n+1,report_ms:+all.median.toFixed(3),
    ban_ms:+reference.median.toFixed(3),report_trials_ms:all.ms,ban_trials_ms:reference.ms})
}

function scale(name,input,rank,check) {
  const run=time(prepare(input,rank),r=>{verify(input,r);check(r)})
  const r=run.last
  result.scale.push({name,n:input.a.length,m:input.b.length,edges:r.edges,
    examined:r.examined,pairs:r.rows.length,rank:r.rank,bytes:Buffer.byteLength(JSON.stringify(r)),
    median_ms:+run.median.toFixed(3),trials_ms:run.ms})
}

const size=quick ? 512 : 50000
const sparse=interleaved(size-1)
scale('interleaved',sparse,'',r=>verifySplit(sparse,r))
scale('interleaved with witness',sparse,'1',r=>{
  verifySplit(sparse,r)
  assert.equal(r.rank,1)
  assert.equal(r.witness.filter(([,b],i)=>b!==r.rows[i][1]).length,(size-1)>>1)
})
const equal=Array(size).fill(0)
scale('dense square',{a:equal,b:equal,t:0},'',r=>{
  assert.equal(r.edges,String(size*size))
  assert.equal(r.examined,size)
  assert.equal(r.rows.length,size)
  assert(r.rows.every(row=>row[3]===null))
})
scale('dense ties',{a:equal,b:equal.slice(1),t:0},'',r=>{
  assert.equal(r.edges,String(size*(size-1)))
  assert.equal(r.examined,2*(size-1))
  assert.equal(r.rows.length,size-1)
  assert(r.rows.every(row=>row[3]==='0'))
})
console.log(JSON.stringify(result,null,2))
