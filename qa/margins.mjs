// node qa/margins.mjs after node tools/build.mjs
// node qa/margins.mjs --self-test checks the references without a build.
// Add --stress to extend the fixed seed from 512 to 8192 cases.
// Enumerate every increasing chain. No rank bounds, DP, or solver internals.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const self = process.argv.includes('--self-test')
if (!self) await import('../web/engine.js')

// All generated differences and sums in the exhaustive oracle are tiny
// integers. Epoch-scale inputs and costs above 2^53 are tested separately.
function enumerate(a, b, offset) {
  const edges = a.flatMap((x, i) => b.map((y, j) => [i+1, j+1, String(y+offset-x)]))
  const delta = edges.map(e => Number(e[2]))
  const paths = []
  function visit(i, j, ids) {
    paths.push(ids)
    for (let u=i; u<a.length; u++) for (let v=j; v<b.length; v++) {
      visit(u+1, v+1, [...ids, u*b.length+v])
    }
  }
  visit(0, 0, [])
  return {edges, delta, paths}
}

function best(paths, costs, limit) {
  let length = -1, cost = Infinity, winners = []
  outer: for (const p of paths) {
    if (p.length < length) continue
    let sum = 0
    for (const id of p) {
      if (costs[id] > limit) continue outer
      sum += costs[id]
    }
    if (p.length > length || sum < cost) {
      length = p.length
      cost = sum
      winners = []
    }
    if (sum === cost) winners.push(p)
  }
  return {length, cost, winners}
}

// A path Y can be optimal under independent edge errors iff it is
// optimal when each of its edges is as cheap as possible and every
// other edge as expensive as possible. Shared edges cancel. Y stays
// feasible and no competing path can gain feasibility or improve its
// relative cost. Include paths of every length: the capacity can change.
function possible({paths, delta}, t, j) {
  const low = delta.map(d => Math.max(0, Math.abs(d)-j))
  const high = delta.map(d => Math.abs(d)+j)
  const viable = paths.filter(p => p.every(id => low[id] <= t))
  return viable.filter(p => {
    const w = high.slice()
    for (const id of p) w[id] = low[id]
    return best(viable, w, t).winners.includes(p)
  })
}

// Cross-check the favourable-scenario argument by independently choosing
// every edge's signed jitter, including the interior points where d=0.
function bruteJitter({paths, delta}, t, j) {
  const w = [], canWin = new Set()
  function assign(id) {
    if (id === delta.length) {
      for (const p of best(paths, w, t).winners) canWin.add(p)
      return
    }
    for (let s=-j; s<=j; s++) {
      w[id] = Math.abs(delta[id]+s)
      assign(id+1)
    }
  }
  assign(0)
  return paths.filter(p => canWin.has(p))
}

// Find the actual outer connected component by repeated endpoint sharing,
// independently of the engine's sorted interval partition.
function component({edges,delta,paths}, id, wide) {
  const ids = new Set([id])
  for (const k of ids) {
    const [x,y] = edges[k]
    for (const [h,[u,v]] of edges.entries()) {
      if ((u === x || v === y) && Math.abs(delta[h]) <= wide) ids.add(h)
    }
  }
  const span = axis => {
    const lines = Array.from(ids, k => edges[k][axis])
    return [Math.min(...lines), Math.max(...lines)]
  }
  const inside = paths.filter(p => p.every(k => ids.has(k)))
  return {a:span(0), b:span(1), inside, small:ids.size <= 16 && inside.length <= 128}
}

function replay(graph, block, id, scenario, t, j, label) {
  const {edges,delta} = graph
  if (j>t) {
    // All residuals can be outside the tolerance simultaneously.
    assert.deepEqual(scenario, {a:[1,edges.at(-1)[0]],b:[1,edges.at(-1)[1]],lower_on:[]}, label)
    return
  }
  assert.deepEqual(scenario.a,block.a,label)
  assert.deepEqual(scenario.b,block.b,label)
  const signature = JSON.stringify(scenario.lower_on)
  const path = block.inside.find(p => JSON.stringify(p.map(k => edges[k].slice(0,2))) === signature)
  assert(path && !path.includes(id), 'invalid counterexample chain '+label)
  const w = delta.map((d,k) => path.includes(k) ? Math.max(0,Math.abs(d)-j) : Math.abs(d)+j)
  assert(best(block.inside,w,t).winners.includes(path), 'nonoptimal counterexample '+label)
}

const ms = ns => String(ns/1e6)
function solve(...args) {
  const r = JSON.parse(globalThis.pairScopeMargins(...args))
  assert.equal(r.error, undefined)
  return r
}

function inspect([a,b,t,offset,j], {brute,stats,mutate}) {
  const graph = enumerate(a, b, offset)
  const {paths, delta, edges} = graph, costs = delta.map(Math.abs)
  const nominal = best(paths, costs, t)
  const allowed = possible(graph, t, j)
  if (brute) assert.deepEqual(allowed, bruteJitter(graph, t, j))
  assert(nominal.winners.every(p => allowed.includes(p)))
  const args = [a.join('\n'), b.join('\n'), 'ns', ms(t), ms(offset), ms(j)]
  const label = JSON.stringify({a,b,t,offset,j})
  const r = self ? null : solve(...args, '')
  if (mutate && r.rows.length) mutate(r)
  const render = p => p.map(id => edges[id])
  const key = p => JSON.stringify(render(p))
  const picked = self ? nominal.winners[0] : nominal.winners.find(p =>
    key(p) === JSON.stringify(r.rows.map(row => row.slice(0,3))))
  assert(picked, 'not a nominal optimum: '+label)
  if (!self) {
    assert.equal(r.version, 'margins-1.0')
    assert.equal(r.unit, 'ns')
    assert.deepEqual([r.left_count, r.right_count], [a.length, b.length])
    assert.deepEqual([r.tolerance_ns, r.offset_ns, r.jitter_ns], [t,offset,j].map(String))
    assert.equal(r.total_ns, String(nominal.cost))
    assert.equal(r.edges, String(costs.filter(c => c<=t).length))
    assert(Number.isInteger(r.examined) && r.examined >= picked.length && r.examined <= +r.edges)
    assert.equal(r.rank, null)
    assert.equal(r.witness, null)
    assert.equal(r.scenario, null)
    assert.equal(r.guard.length, picked.length)
    assert.equal(r.certified.length, picked.length)
    assert.equal(r.decided.length, picked.length)
  }
  for (const [i,id] of picked.entries()) {
    // Delete the actual row pair everywhere, even if another assignment
    // could have moved it to a different rank. Preserve the original k.
    const alt = best(paths.filter(p => !p.includes(id)), costs, t)
    const margin = alt.length < nominal.length ? null : String(alt.cost-nominal.cost)
    const forced = allowed.every(p => p.includes(id))
    if (j === 0) assert.equal(forced, margin !== '0')
    if (self) continue
    assert.deepEqual(r.rows[i], [...edges[id],margin], 'wrong replacement cost '+label)
    assert(['fixed','exchange','capacity','budget'].includes(r.guard[i]), label)
    assert.equal(r.certified[i], r.guard[i] === 'fixed', label)
    const block = component(graph,id,t+j)
    assert.equal(typeof r.decided[i], 'boolean')
    const n = block.a[1]-block.a[0]+1, m = block.b[1]-block.b[0]+1
    const oneSkip = Math.abs(n-m)===1 && block.inside.some(p =>
      p.length===Math.min(n,m) && p.every(k => costs[k]<=t-j))
    if (r.certified[i] || j === 0 || j>t || block.small || oneSkip) assert(r.decided[i], label)
    // Check both directions. A conclusive rejection must have a counterexample.
    if (r.decided[i]) assert.equal(r.certified[i], forced, 'certificate mismatch '+label)
    if (stats) {
      stats.pairs++
      if (forced) stats[r.guard[i]]++
      else if (r.decided[i]) stats.disproved++
    }
    const ranked = solve(...args, String(i+1))
    assert.equal(ranked.rank, i+1)
    assert.deepEqual(ranked.rows, r.rows, label)
    assert.deepEqual(ranked.certified, r.certified, label)
    assert.deepEqual(ranked.decided, r.decided, label)
    assert.deepEqual(ranked.guard, r.guard, label)
    if (j>0 && !forced && r.decided[i]) replay(graph,block,id,ranked.scenario,t,j,label)
    else assert.equal(ranked.scenario,null,label)
    if (margin === null) assert.equal(ranked.witness, null, label)
    else assert(alt.winners.some(p => key(p) === JSON.stringify(ranked.witness)),
      'invalid witness at rank '+(i+1)+' in '+label)
  }
  return r
}

// Keep the same failing assertion and shrink until no single row can be
// removed or integer magnitude reduced. Preserve row order and nonempty CSVs.
function* reductions(c) {
  for (const side of [0,1]) {
    const xs = c[side]
    for (let k=0; k<xs.length; k++) {
      if (xs.length>1) {
        const next = c.slice()
        next[side] = xs.filter((_,i) => i!==k)
        yield next
      }
      for (let x=xs[k-1]??0; x<xs[k]; x++) {
        const next = c.slice()
        next[side] = xs.slice()
        next[side][k] = x
        yield next
      }
    }
  }
  for (const i of [2,3,4]) for (let x=0; x<Math.abs(c[i]); x++) {
    const next = c.slice()
    next[i] = x * Math.sign(c[i])
    yield next
  }
}
function check(a,b,t,offset,j,options={}) {
  let c = [a,b,t,offset,j]
  try { return inspect(c,options) }
  catch (error) {
    const site = e => e.stack.split('\n').find(s => s.includes('at inspect ('))
    const target = site(error)
    shrink: while (target) {
      for (const next of reductions(c)) {
        try { inspect(next,{...options,stats:null}) }
        catch (e) {
          if (site(e) !== target) continue
          c = next
          continue shrink
        }
      }
      break
    }
    throw new Error('Reduced [A,B,t,offset,jitter] in ns = '+JSON.stringify(c)+'\n'+error.message,{cause:error})
  }
}

// Among the pairs that the independent oracle proves invariant, count
// both positive certificates and conservative abstentions by reason.
function statistics(ctx) {
  const stats = {pairs:0,fixed:0,capacity:0,exchange:0,budget:0,disproved:0}
  if (!self) ctx.after(() => {
    const {pairs,fixed,capacity,exchange,budget,disproved} = stats
    const invariant = fixed+capacity+exchange+budget
    ctx.diagnostic('Positive jitter — '+pairs+' selected, '+invariant+' invariant, '+fixed+
      ' certified. Invariant but unconfirmed: capacity '+capacity+', exchange '+exchange+', budget '+budget+
      '. Counterexamples replayed '+disproved+', changing but unconfirmed '+(pairs-invariant-disproved))
  })
  return stats
}

test('all tiny ordered streams and independent edge errors of −1, 0 or +1 ns', ctx => {
  const options = {brute:true,stats:statistics(ctx)}
  const streams = []
  for (let x=0; x<=2; x++) {
    streams.push([x])
    for (let y=x; y<=2; y++) streams.push([x,y])
  }
  for (const a of streams) for (const b of streams) {
    for (const s of [-1,0,1]) for (const t of [0,1,2]) check(a,b,t,s,1,options)
  }
  // Interior optima and an uncertainty interval wider than the tolerance.
  check([0,3], [1,2], 1, 0, 2, options)
})

const count = process.argv.includes('--stress') ? 8192 : 512
test(count+' seeded cases with every selected pair forbidden in turn, at zero and positive jitter', ctx => {
  const stats = statistics(ctx)
  let seed = 0x51b7742
  const rand = n => ((seed=(Math.imul(seed,1664525)+1013904223)>>>0)>>>8)%n
  function stream() {
    let x = rand(5)
    return Array.from({length:1+rand(5)}, () => x+=rand(4))
  }
  for (let i=0; i<count; i++) {
    const a=stream(), b=stream(), t=rand(6), s=rand(7)-3
    check(a,b,t,s,0)
    check(a,b,t,s,1+rand(3),{stats})
  }
})

test('outer component boundaries and large blocks against every possible winning chain', ctx => {
  const stats = statistics(ctx)
  // All lists below have one connected outer block. The two limits can
  // be exceeded independently. The empty chain counts toward the limit.
  function block(a,b,t,j,edgeCount,chainCount) {
    const g = enumerate(a,b,0)
    assert.equal(g.delta.filter(d => Math.abs(d)<=t+j).length,edgeCount)
    assert.equal(component(g,0,t+j).inside.length,chainCount)
    return check(a,b,t,0,j,{stats})
  }
  block([0], Array(16).fill(0), 1,1,16,17)
  block([0], Array(17).fill(0), 1,1,17,18)
  block([0,4,7,8,10,11], [0,1,2,5,8], 2,1,12,128)
  block([0,5,10,15,18], [0,2,6,10,11,15], 3,1,10,129)
  const stable = block([0,5,10,15,20,25], [1,6,11,16,21], 3,1,10,144)
  if (!self) assert.deepEqual(stable.certified,Array(5).fill(true))
  // Full rectangles, many feasible paths, and equal clock readings.
  block([0,2,4,6,8,10], [0,2,4,6,7,8,10], 11,1,42,1716)
  block([0,1,3,6,12,12,17,18], [0,2,3,6,9,13,17], 18,2,56,6435)
  // Both directions of rectangular assignment. The shorter stream
  // fits in the narrow graph, so the wide-graph certificate is tested
  // even when the oracle finds several different perturbed optima.
  let state = 0x23daf9
  function stream(n) {
    let x = 0
    return Array.from({length:n}, () => {
      state = (Math.imul(state,1664525)+1013904223)>>>0
      return x += state>>>29
    })
  }
  for (let i=0; i<64; i++) {
    block(stream(5+i%2),stream(6-i%2),45,1+i%2,30,462)
  }
})

test('two extra rows in a dense component, including partially conclusive reports', ctx => {
  const stats = statistics(ctx)
  let state=0x29f32
  function stream(n) {
    let x=0
    return Array.from({length:n}, () => {
      state = (Math.imul(state,1664525)+1013904223)>>>0
      return x += state>>>29
    })
  }
  for (let i=0; i<48; i++) {
    const a=stream(5), b=stream(7)
    // All 35 edges qualify even at the inner tolerance. Neither the
    // single-skip case nor the bounded 16-edge procedure is applicable.
    check(i%2?a:b, i%2?b:a, 52, 0, 1+(i%3), {stats})
  }
})

if (!self) {
  test('one skipped row, both orientations, direct cubic comparison of every skip against every rival', ctx => {
    let seed = 0x4329ab, certified = 0, variable = 0
    const rand = n => ((seed=(Math.imul(seed,1664525)+1013904223)>>>0)>>>8)%n
    const runs = count===512 ? 48 : 256
    for (let iter=0; iter<runs; iter++) {
      const k=9+rand(32), offset=rand(7)-3, t=4, j=1+rand(2), flip=iter%2===1
      // The planted pairs fit in t-j. The step bound keeps the outer
      // component connected, even when an independent extra row is inserted.
      let x=10
      const short=Array.from({length:k}, () => x+=1+rand(3))
      const long=short.map(z => z+rand(5)-2)
      long.push(short[rand(k)]+rand(5)-2)
      long.sort((x,y) => x-y)
      const a=flip?long:short, b=(flip?short:long).map(z => z-offset)
      const args=[a.join('\n'),b.join('\n'),'ns',ms(t),ms(offset),ms(j)]
      const label=JSON.stringify({a,b,t,offset,j})
      // Materialize each path by deleting one long row, without the linear
      // scan or any prefix recurrence. The kth pair must exist in all worlds.
      const paths=long.map((_,skip) => long.flatMap((_,q) =>
        q===skip ? [] : [[q,Math.abs(long[q]-short[q-(q>skip?1:0)])]]))
      const price=(p,y) => {
        let sum=0
        for (let i=0; i<k; i++) {
          const [col,d]=p[i]
          const cost=!y ? d : y[i][0]===col ? Math.max(0,d-j) : d+j
          if (cost>t) return Infinity
          sum+=cost
        }
        return sum
      }
      const winners=paths.filter(y => {
        const target=price(y,y)
        return target<Infinity && paths.every(p => price(p,y)>=target)
      })
      const r=solve(...args,'')
      const nominal=paths.find(p => p.every(([col],i) => r.rows[i][flip?0:1]===col+1))
      assert(nominal && winners.includes(nominal), label)
      assert.equal(price(nominal),Math.min(...paths.map(p => price(p))),label)
      const movable=[]
      for (let i=0; i<k; i++) {
        const fixed=winners.every(p => p[i][0]===nominal[i][0])
        const alt=Math.min(...paths.filter(p => p[i][0]!==nominal[i][0]).map(p => price(p)))
        assert.equal(r.rows[i][3],alt===Infinity?null:String(alt-price(nominal)),label)
        assert.equal(r.decided[i],true,label)
        assert.equal(r.certified[i],fixed,label)
        if (fixed) certified++
        else { variable++; movable.push(i) }
      }
      if (movable.length) {
        const i=movable[rand(movable.length)]
        const scenario=solve(...args,String(i+1)).scenario
        assert.deepEqual(scenario.a,[1,a.length])
        assert.deepEqual(scenario.b,[1,b.length])
        const path=winners.find(p => p.every(([col],h) =>
          scenario.lower_on[h][flip?0:1]===col+1 && scenario.lower_on[h][flip?1:0]===h+1))
        assert(path && path[i][0]!==nominal[i][0],label)
      }
    }
    assert(certified && variable)
    ctx.diagnostic(runs+' planted single-skip cases, '+certified+' invariant, '+variable+' variable')
  })

  test('49,999 against 50,000 identical stamps, every rank can move', () => {
    const n=49999, i=24999
    const r=solve('0\n'.repeat(n),'0\n'.repeat(n+1),'ns',ms(1),'0',ms(1),String(i+1))
    assert.equal(r.edges,'2499950000')
    assert.equal(r.examined,2*n)
    assert.equal(r.rows.length,n)
    assert(r.rows.every(([a,b,d,m],h) => a===h+1 && (b===a || b===a+1) && d==='0' && m==='0'))
    assert(r.decided.every(Boolean))
    assert(!r.certified.some(Boolean))
    for (const chain of [r.scenario.lower_on,r.witness]) {
      assert.equal(chain.length,n)
      assert.notEqual(chain[i][1],r.rows[i][1])
      assert(chain.every(([a,b],h) => a===h+1 && b>=a && b<=a+1 && (!h || b>chain[h-1][1])))
    }
  })

  test('negative controls shrink a one-nanosecond cost error and a forged positive certificate', () => {
    const badCost = r => {
      if (r.rows[0][3] !== null) r.rows[0][3] = String(BigInt(r.rows[0][3])+1n)
    }
    const forged = r => { r.guard[0]='fixed'; r.certified[0]=r.decided[0]=true }
    assert.throws(() => check([3,14],[2,4,13],3,0,1,{mutate:badCost}),
      /in ns = \[\[0\],\[0,0\],0,0,0\]\nwrong replacement cost/)
    assert.throws(() => check([3,14],[2,4,13],3,0,1,{mutate:forged}),
      /in ns = \[\[0\],\[0\],0,0,1\]\ncertificate mismatch/)
  })

  test('nonvacuous certification, an entering competitor and a disappearing hit', () => {
    assert.deepEqual(check([4], [4,9], 4, 0, 1).certified, [true])
    assert.deepEqual(check([4], [2,7], 2, 0, 1).certified, [false])
    assert.deepEqual(check([4], [6], 2, 0, 1).certified, [false])
  })

  test('one nanosecond replacement gap above 2^53 total cost, all rows must move', () => {
    const n = 128, origin = 8800000000000000000n, day = 86400000000000n
    const a = (origin+'\n').repeat(n)
    const b = ((origin+day-1n)+'\n').repeat(n)+(origin+day)
    const r = solve(a,b,'ns','86400000','0','0','1')
    assert.equal(r.total_ns, String(BigInt(n)*(day-1n)))
    assert.equal(r.rows.length,n)
    assert.equal(r.witness.length,n)
    for (let i=1; i<=n; i++) {
      assert.deepEqual(r.rows[i-1],[i,i,String(day-1n),'1'])
      assert.deepEqual(r.witness[i-1],[i,i+1,String(i===n ? day : day-1n)])
    }
  })

  test('an over-budget outer block and a capacity change leave a third block certifiable', () => {
    // The nominal optimum is unique. Widening only the first block
    // leaves 800*(1500-800+1) candidate edges after rank pruning.
    const a = '0\n'.repeat(800)+'10\n20'
    const b = '0\n'.repeat(800)+'2\n'.repeat(700)+'11\n20'
    const r = solve(a,b,'ns',ms(1),'0',ms(1),'')
    assert.equal(r.rows.length,802)
    assert(r.rows.every(row => row[3] === null))
    assert.deepEqual(r.guard,[...Array(800).fill('budget'),'capacity','fixed'])
    assert.deepEqual(r.certified,[...Array(801).fill(false),true])
  })

  test('CLI preserves source lines, epoch precision and errors without partial output', () => {
    const cli = fileURLToPath(new URL('../bin/margins.mjs', import.meta.url))
    const cwd = mkdtempSync(join(tmpdir(),'pair margins '))
    const files = []
    function fixture(name, body) {
      const path = join(cwd,name)
      writeFileSync(path,body,{flag:'wx'})
      files.push(path)
    }
    function run(...extra) {
      const p = spawnSync(process.execPath,[cli,'a.csv','b.csv','--unit','ns',
        '--tolerance','0.000003','--offset=-0.000001',...extra],
        {cwd,encoding:'utf8',timeout:10000,windowsHide:true})
      if (p.error) throw p.error
      return p
    }
    try {
      fixture('a.csv','\ufefftime\r\n# source\r\n8800000000000000004\n')
      fixture('b.csv','\n8800000000000000004\n\n8800000000000000007')
      const p = run('--rank','1','--jitter','0.000001')
      assert.equal(p.status,0,p.stderr)
      const r = JSON.parse(p.stdout)
      assert.deepEqual(r.rows,[[3,2,'-1','1']])
      assert.deepEqual(r.witness,[[3,4,'2']])
      assert.deepEqual(r.certified,[false])
      assert.deepEqual(r.decided,[true])
      assert.deepEqual(r.scenario,{a:[3,3],b:[2,4],lower_on:[[3,4]]})
      const header='rank,a_line,b_line,delta_ns,margin_ns,guard,decided\n'
      assert.equal(run('--format','accepted','--jitter','0.000001').stdout, header)
      assert.equal(run('--format','csv','--jitter','0.000001').stdout, header+'1,3,2,-1,1,exchange,true\n')
      assert.equal(run('--format','accepted','--jitter','0').stdout, header+'1,3,2,-1,1,fixed,true\n')
      for (const args of [['--rank','2'],['--jitter=-1'],['--unknown']]) {
        const bad = run(...args)
        assert.equal(bad.status,2)
        assert.equal(bad.stdout,'')
        assert(bad.stderr.trim())
      }
    } finally {
      for (const path of files) unlinkSync(path)
      rmdirSync(cwd)
    }
  })
}
