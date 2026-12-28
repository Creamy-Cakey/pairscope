// Independent Node.js 20+ oracle. No generated code or production helpers imported.
// node qa/oracle.mjs [--cases 1000] [--seed 0x5eed2026]
// node qa/oracle.mjs --self-test   (references only, no engine required)
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { runInNewContext } from 'node:vm'

const { values: opt } = parseArgs({ options: {
  cases: { type: 'string', default: '1000' },
  seed: { type: 'string', default: '0x5eed2026' },
  'self-test': { type: 'boolean', default: false },
}})
const seed = Number(opt.seed), cases = Number(opt.cases)
assert(Number.isInteger(seed) && seed > 0 && seed <= 0xffffffff, 'seed must be a nonzero uint32')
assert(Number.isSafeInteger(cases) && cases >= 0, 'cases must be a nonnegative integer')
let state = seed
function rand(n) {
  state ^= state << 13
  state ^= state >>> 17
  state ^= state << 5
  return (state >>> 0) % n
}

const abs = x => x < 0n ? -x : x
const better = (a,b) => a[0] === b[0] ? (a[1] <= b[1] ? a : b) : (a[0] > b[0] ? a : b)
// Literal prefix recurrence. BigInt cost never goes through floating point.
function grid(a,b,t) {
  const d = Array.from({length:a.length+1}, () => Array(b.length+1).fill([0,0n]))
  for (let i=1; i<=a.length; i++) for (let j=1; j<=b.length; j++) {
    let best = better(d[i-1][j],d[i][j-1])
    const w = abs(b[j-1]-a[i-1])
    if (w <= t) {
      const [n,cost] = d[i-1][j-1]
      best = better(best,[n+1,cost+w])
    }
    d[i][j] = best
  }
  return d
}

function dense(a,b,t) {
  return grid(a,b,t)[a.length][b.length]
}

// No sparse traversal, greedy bound, or rank pruning. Try forcing each
// individual cell between the upper-left and lower-right submatrices.
function auditRanks(a,b,t,got,exact) {
  const pre=grid(a,b,t), suf=grid([...a].reverse(),[...b].reverse(),t)
  const [k,cost]=pre[a.length][b.length], choices=Array(k).fill(0)
  let participating=0
  for (let i=0;i<a.length;i++) for (let j=0;j<b.length;j++) {
    const d=abs(a[i]-b[j])
    if (d>t) continue
    const [r,l]=pre[i][j], [s,c]=suf[a.length-i-1][b.length-j-1]
    if (r+1+s!==k) continue
    participating++
    if (l+d+c===cost) choices[r]++
  }
  assert.deepEqual(got.stability.choices,choices,'choices at every rank')
  assert.equal(got.stability.forced_count,choices.filter(x=>x===1).length)
  assert.equal(exact.mode,'exact',exact.error)
  assert.equal(exact.edges,got.edges)
  assert(exact.examined>=participating && exact.examined<=got.edges,'pruning bound')
  assert.deepEqual(exact.optimal,got.optimal,'same deterministic optimum after pruning')
  assert.deepEqual(exact.stability,got.stability,'same ambiguity after pruning')
  const alt=got.stability.alternative
  if (choices.some(x=>x>1)) {
    assert.notDeepEqual(alt,got.optimal.pairs)
    const sums=alt.map(([i,j])=>abs(a[i]-b[j]))
    const other={...got.optimal,pairs:alt,max:Number(sums.reduce((x,y)=>x>y?x:y,0n))/1e6}
    assert.deepEqual(auditPairs(other,'optimal',a,b,t),[k,cost])
    counts.ambiguous++
  } else assert.deepEqual(alt,[])
}

// Enumerate every ordered matching, including empty and non-maximal ones.
function brute(a,b,t) {
  let count=0, minimum=0n
  function visit(i0,j0,n,cost) {
    if (n > count || (n === count && cost < minimum)) {
      count = n
      minimum = cost
    }
    for (let i=i0; i<a.length; i++) for (let j=j0; j<b.length; j++) {
      const w=abs(a[i]-b[j])
      if (w <= t) visit(i+1,j+1,n+1,cost+w)
    }
  }
  visit(0,0,0,0n)
  return [count,minimum]
}

function checkReferences() {
  const streams=[]
  function extend(s) {
    if (s.length) streams.push(s)
    if (s.length < 3) for (let x=s.at(-1) ?? 0n; x<=2n; x++) extend([...s,x])
  }
  extend([])
  let runs=0
  for (const a of streams) for (const b of streams)
    for (const shift of [-1n,0n,1n]) for (const t of [0n,1n,2n]) {
      const aligned=b.map(x=>x+shift)
      assert.deepEqual(dense(a,aligned,t),brute(a,aligned,t))
      runs++
    }
  assert.equal(runs,3249)
  return runs
}

const MS=1_000_000n, scale={ns:1n, us:1000n, ms:MS, s:1000n*MS}
function decimal(ns,unit) {
  const n=abs(ns), k=scale[unit], tail=n%k
  return (ns<0n?'-':'') + String(n/k) + (tail ? '.'+String(tail).padStart(String(k).length-1,'0').replace(/0+$/,'') : '')
}
function ms(value,ns,label) {
  assert(Number.isFinite(value),label+' must be finite')
  assert(Math.abs(value*1e6-Number(ns)) < 0.001, label+': '+value+' ms vs '+ns+' ns')
}
const order = ([i,j],[k,l]) => i-k || j-l
const scoreEdge = (a,b) => abs(a[2])===abs(b[2]) ? order(a,b) : abs(a[2])<abs(b[2]) ? -1 : 1
const indices = pairs => pairs.map(([i,j])=>[i,j]).sort(order)

function auditPairs(actual,name,a,b,t) {
  const L=new Set(), R=new Set()
  let total=0n, max=0n, lastI=-1, lastJ=-1
  for (const [i,j,delta] of actual.pairs) {
    assert(Number.isInteger(i) && i>=0 && i<a.length && !L.has(i), name+' invalid or repeated left index')
    assert(Number.isInteger(j) && j>=0 && j<b.length, name+' invalid right index')
    if (name!=='nearest') assert(!R.has(j), name+' reused a right index')
    if (name==='optimal') assert(i>lastI && j>lastJ,'optimal pairs must be strictly ordered')
    L.add(i); R.add(j); lastI=i; lastJ=j
    const w=abs(b[j]-a[i])
    assert(w<=t,name+' pair outside tolerance')
    ms(delta,b[j]-a[i],name+' signed error')
    total+=w
    if(w>max) max=w
  }
  assert.equal(actual.count,L.size,name+' count')
  assert.equal(actual.distinct,R.size,name+' distinct')
  assert.equal(actual.reused,L.size-R.size,name+' reused')
  assert.equal(actual.total_ns,String(total),name+' total_ns')
  if(L.size) {
    ms(actual.max,max,name+' max')
    assert(Number.isFinite(actual.mean) && Math.abs(actual.mean*1e6-Number(total)/L.size)<0.001,name+' mean absolute error')
  }
  return [L.size,total]
}

function loadEngine() {
  const filename=new URL('../web/engine.js',import.meta.url)
  const source=readFileSync(filename,'utf8')
  const sandbox={TextEncoder,TextDecoder}
  runInNewContext(source,sandbox,{filename:filename.pathname,timeout:10000})
  assert.equal(typeof sandbox.pairScopeAnalyze,'function','web/engine.js must export pairScopeAnalyze')
  const full = (...args) => {
    const result=sandbox.pairScopeAnalyze(...args)
    assert.equal(typeof result,'string','expected serialized JSON')
    return JSON.parse(result)
  }
  full.exact = (...args) => JSON.parse(sandbox.pairScopeAnalyzeExact(...args))
  return full
}

const counts={referenceOnly:checkReferences(),fixed:0,random:0,ambiguous:0,bruteAgainstEngine:0,curvePoints:0,csv:0,invalid:0}
if (opt['self-test']) {
  console.log('Reference check only. No engine loaded.',counts.referenceOnly,'dense vs brute cases passed.')
  process.exit(0)
}
const analyze=loadEngine()
function sample(label,a,right,t,shift=0n,unit='ns') {
  const toText=xs=>xs.map(x=>decimal(x,unit)).join('\n')
  const args=[toText(a),toText(right),unit,decimal(t,'ms'),decimal(shift,'ms')]
  try {
    const got=analyze(...args)
    assert(!('error' in got),'unexpected rejection: '+JSON.stringify(got.error))
    ms(got.tolerance,t,'tolerance')
    ms(got.offset,shift,'offset')
    for (const [rows,source] of [[got.left,a],[got.right,right]]) {
      assert.deepEqual(rows.map(r=>r.ns),source.map(String),'raw timestamps')
      assert.deepEqual(rows.map(r=>r.line),source.map((_,i)=>i+1),'source lines')
    }
    const b=right.map(x=>x+shift)
    const edges=[],nearest=[],greedy=[]
    for (let i=0;i<a.length;i++) {
      const choices=[]
      for (let j=0;j<b.length;j++) if (abs(b[j]-a[i])<=t) choices.push([i,j,b[j]-a[i]])
      edges.push(...choices)
      if (choices.length) nearest.push(choices.sort(scoreEdge)[0])
    }
    assert.equal(got.edges,edges.length,'candidate edge count')
    const usedL=new Set(),usedR=new Set()
    for (const e of edges.sort(scoreEdge)) {
      if (usedL.has(e[0]) || usedR.has(e[1])) continue
      usedL.add(e[0]); usedR.add(e[1]); greedy.push(e)
    }
    for (const [name,expected] of [['nearest',nearest],['greedy',greedy]]) {
      auditPairs(got[name],name,a,b,t)
      assert.deepEqual(indices(got[name].pairs),indices(expected),name+' assignments')
    }
    const optimum=auditPairs(got.optimal,'optimal',a,b,t)
    assert.deepEqual(optimum,dense(a,b,t),'optimal [count, cost_ns]')
    auditRanks(a,b,t,got,analyze.exact(...args))
    const ca=new Set(got.cover.a), cb=new Set(got.cover.b)
    assert.equal(ca.size+cb.size,optimum[0],"upper and lower bounds agree")
    const matched=new Set(got.optimal.pairs.map(p=>p[0]))
    const outside=[],contended=[]
    for (const [i,x] of a.entries()) {
      let possible=false
      for (const [j,y] of b.entries()) if (y>=x-t && y<=x+t) {
        assert(ca.has(i)||cb.has(j),'an uncovered candidate refutes the certificate')
        possible=true
      }
      if (!matched.has(i)) (possible?contended:outside).push(i)
    }
    assert.deepEqual(got.unmatched,{outside,contended})
    const tight=BigInt(got.tight_ns)
    assert(tight>=0n && tight<=t && Math.round(got.tight_ms*1e6)===Number(tight))
    assert.equal(dense(a,b,tight)[0],optimum[0],'tight tolerance must retain optimal count')
    if(tight>0n) assert(dense(a,b,tight-1n)[0]<optimum[0],'threshold is minimal to 1 ns')
    if (a.length+b.length<=12) {
      assert.deepEqual(optimum,brute(a,b,t),'exhaustive [count, cost_ns]')
      counts.bruteAgainstEngine++
    }
    assert(Array.isArray(got.curve) && got.curve.length,'missing tolerance curve')
    let prev=-1
    for (const [threshold,count] of got.curve) {
      assert(Number.isFinite(threshold) && threshold>=0 && threshold>=prev,'invalid curve thresholds')
      assert.equal(count,dense(a,b,BigInt(Math.round(threshold*1e6)))[0],'curve at '+threshold+' ms')
      prev=threshold
      counts.curvePoints++
    }
  } catch(e) {
    console.error(JSON.stringify({label,seed,args}))
    throw e
  }
}

const epoch=1_700_000_000_123_456_789n
const fixed=[
  ['nearest reuse / greedy trap',[0n,4n*MS],[3n*MS,7n*MS],4n*MS],
  ['greedy crosses',[0n,4n*MS],[3n*MS,9n*MS],9n*MS],
  ['minimum cost after count',[0n,8n],[1n,2n,9n],8n],
  ['exact duplicate run',[9n,9n,9n],[9n,9n],0n],
  ['equal distance earliest index',[5n,5n],[4n,4n,6n],1n],
  ['disjoint',[0n],[1n],0n],
  ['inclusive boundary',[3n,6n],[2n,7n],1n],
  ['right offset negative',[0n,3n],[3n,6n],0n,-3n],
  ['right offset positive',[4n,7n],[1n,4n],0n,3n],
  ['epoch ±1 ns',[epoch,epoch+2n],[epoch+1n,epoch+2n],1n],
  ['nine decimal seconds',[epoch,epoch+8n],[epoch-1n,epoch+7n],0n,1n,'s'],
  ['sub-microsecond precision',[epoch],[epoch-1n,epoch+1n],1n,0n,'us'],
  ['fractional milliseconds',[epoch],[epoch+1n],1n,0n,'ms'],
  ['dense ties',Array(24).fill(epoch),Array(28).fill(epoch),0n],
]
for (const args of fixed) { sample(...args); counts.fixed++ }
for (let i=0;i<cases;i++) {
  const unit=['ns','us','ms','s'][i%4]
  const step=[1n,1000n,MS][rand(3)]
  const origin=rand(2)?epoch:1_000_000_000n
  function stream() {
    let cursor=origin+step*BigInt(rand(4))
    return Array.from({length:1+rand(9)},()=>cursor+=step*BigInt(rand(5)))
  }
  sample('random '+i,stream(),stream(),step*BigInt(rand(9)),step*BigInt(rand(9)-4),unit)
  counts.random++
}

// Source line numbers must still refer to physical rows after CSV import.
for (const header of ['timestamp','time','t','stamp']) {
  const left=header+',frame\r\n\r\n# capture\r\n0,a\r\n4,b\r\n'
  const right=header+',id\n3,a\n# skip\n\n7,b\n'
  const got=analyze(left,right,'ms','4','0')
  assert(!got.error,header+' CSV rejected: '+got.error)
  assert.deepEqual(got.left.map(x=>x.line),[4,5])
  assert.deepEqual(got.right.map(x=>x.line),[2,5])
  assert.deepEqual(indices(got.optimal.pairs),[[0,0],[1,1]])
  assert.equal(got.optimal.total_ns,'6000000')
  counts.csv++
}

for (const args of [
  ['', '0','ns','0','0'], ['0','\n','ns','0','0'],
  ['3\n2','0','ns','4','0'], ['0','2\n1','ms','0','0'],
  ['-1','1','ns','4','0'], ['1','0','ms','-1','0'],
  ['0','1','ns','NaN','0'], ['0','0','ms','1','Infinity'],
  ['0','0','fortnight','1','0'], ['0.0000000001','1','s','1','0'],
]) {
  assert(analyze(...args).error,'expected rejection of '+JSON.stringify(args))
  counts.invalid++
}
assert(analyze('0\n'.repeat(50001),'1','ns','0','0').error,'expected rejection above 50,000 rows')
counts.invalid++
console.log(JSON.stringify({seed,...counts}))
