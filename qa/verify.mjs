#!/usr/bin/env node
// The default check is linear. --strict solves the secondary objective too.
// Only --self-test uses the engine. Both checks need just Node and a report.
import { readFileSync } from 'node:fs'

const scope = '仅证明报告中时间戳和参数下的最大配对数，不证明 L1 总偏差最小。'
const strictScope = '严格模式依据报告内的时间戳和窗口复算最大对数、最小总绝对偏差和各名次的等优候选数。' +
  '不核对原文件、其他策略或容差曲线。'
const help = `用法  node qa/verify.mjs report.json
      node qa/verify.mjs -              从标准输入读取
      node qa/verify.mjs --strict report.json   支持完整报告和 exact-1.0，也可用 -
      node qa/verify.mjs --self-test    用 CLI 报告验证正常和篡改样例
默认模式${scope}
${strictScope}`
function requireThat(condition, message) {
  if (!condition) throw Error(message)
}

// Milliseconds have at most six decimals and the window is at most one day.
// Every admissible nanosecond count therefore fits exactly in a JS integer.
function ns(ms, label) {
  requireThat(Number.isFinite(ms) && Math.abs(ms) <= 86400000, label+' 超出范围')
  const n = Math.round(ms * 1e6)
  requireThat(n / 1e6 === ms, label+' 必须精确到整纳秒')
  return BigInt(n)
}

function timestamps(stream, name, shift = 0n) {
  requireThat(Array.isArray(stream) && stream.length && stream.length <= 50000, name+' 轨长度无效')
  let prev = -1n
  return stream.map((point, i) => {
    const raw = point?.ns
    requireThat(typeof raw === 'string' && /^\d{1,19}$/.test(raw), name+i+' 时间戳无效')
    const t = BigInt(raw)
    requireThat(t <= 9000000000000000000n && t >= prev, name+i+' 时间戳越界或倒退')
    prev = t
    return t + shift
  })
}

const index = (i, length) => Number.isInteger(i) && i >= 0 && i < length
function membership(list, length, name) {
  requireThat(Array.isArray(list) && list.length <= length, name+' 缺失或过长')
  const mask = new Uint8Array(length)
  for (const i of list) {
    requireThat(index(i, length) && !mask[i], name+' 含非法或重复索引')
    mask[i] = 1
  }
  return mask
}

function checkPairs(pairs, count, a, b, w) {
  requireThat(Array.isArray(pairs) && pairs.length === count &&
    count <= Math.min(a.length, b.length), '声明的配对数与配对记录不符')
  const matched = new Uint8Array(a.length)
  let lastA = -1, lastB = -1
  let total = 0n, peak = 0n
  for (const pair of pairs) {
    requireThat(Array.isArray(pair) && pair.length === 3, '配对记录格式错误')
    const [i, j, delta] = pair
    requireThat(index(i, a.length) && index(j, b.length), '配对索引越界')
    requireThat(i > lastA && j > lastB, '配对必须严格保序且一对一')
    const d = b[j] - a[i]
    requireThat(d >= -w && d <= w, '配对超出容差')
    requireThat(d === ns(delta, '配对偏差'), '配对偏差与时间戳不符')
    const residual = d < 0n ? -d : d
    total += residual
    if (residual > peak) peak = residual
    matched[i] = 1
    lastA = i
    lastB = j
  }
  return {matched, total, peak}
}

function checkCover({cover, unmatched, optimal, edges: expected}, matched, a, b, w) {
  // Upper bound. Each disjoint edge uses a different vertex of a cover.
  // A cover of size K rules out K+1 pairs, even without the order constraint.
  const inA = membership(cover?.a, a.length, 'cover.a')
  const inB = membership(cover?.b, b.length, 'cover.b')
  requireThat(cover.a.length + cover.b.length === optimal.count, '点覆盖大小与配对数不同')
  const outside = membership(unmatched?.outside, a.length, 'unmatched.outside')
  const contended = membership(unmatched?.contended, a.length, 'unmatched.contended')

  // As A advances, both window boundaries move only right. In the graph
  // remaining after removing the cover, free is the first uncovered B at
  // or after the lower boundary. If it is too late, all later B are too late.
  let lo = 0, hi = 0, free = 0, edges = 0
  for (let i = 0; i < a.length; i++) {
    const start = a[i] - w, end = a[i] + w
    while (lo < b.length && b[lo] < start) lo++
    while (hi < b.length && b[hi] <= end) hi++
    edges += hi - lo
    free = Math.max(free, lo)
    while (free < b.length && inB[free]) free++
    requireThat(inA[i] || free >= hi, `候选边 A[${i}]—B[${free}] 未覆盖`)
    requireThat(Boolean(outside[i]) === (!matched[i] && lo === hi) &&
      Boolean(contended[i]) === (!matched[i] && lo < hi), `A[${i}] 未配对分类不符`)
  }
  requireThat(edges === expected, '候选边数与时间窗口不符')
}

// Pair the earliest feasible heads or the latest feasible tails. Both sweeps
// use the original window, independently of the claimed K and the witness.
function extremes(a, b, w, reverse) {
  const step = reverse ? -1 : 1, pairs = []
  let i = reverse ? a.length-1 : 0, j = reverse ? b.length-1 : 0
  while (i >= 0 && i < a.length && j >= 0 && j < b.length) {
    const d = reverse ? a[i]-b[j] : b[j]-a[i]
    if (d > w) i += step
    else if (d < -w) j += step
    else {
      pairs.push([i,j])
      i += step
      j += step
    }
  }
  return reverse ? pairs.reverse() : pairs
}

function spans(a, b, w, exact) {
  const first = extremes(a,b,w,false), last = extremes(a,b,w,true)
  const k = first.length
  requireThat(last.length === k, '正向与反向最大对数不同')
  let lo = 0, hi = 0, u = 0, end = 0, edges = 0, size = 0
  const rows = []
  for (let i = 0; i < a.length; i++) {
    while (lo < b.length && b[lo] < a[i]-w) lo++
    while (hi < b.length && b[hi] <= a[i]+w) hi++
    edges += hi-lo
    let start = lo, stop = hi
    if (exact) {
      // Every K-chain has its r-th edge between first[r] and last[r]
      // in both coordinates. Thus possible ranks for i are in [u,end).
      while (u < k && last[u][0] < i) u++
      while (end < k && first[end][0] <= i) end++
      if (u >= end) continue
      start = Math.max(start, first[u][1])
      stop = Math.min(stop, last[end-1][1]+1)
    }
    // For a full v1 report we can deliberately avoid any rank pruning.
    if (start < stop) {
      size += stop-start
      requireThat(size <= 500_000, '严格复算需要处理的候选数超过 500000')
      rows.push([i,start,stop])
    }
  }
  return {rows, k, size, edges}
}

// Range maximum under lexicographic (count, -cost). Each leaf represents
// a B index, each internal node a contiguous interval. Even 50,000 whole
// days of absolute error fit in signed 64 bits (4.32e18 ns).
function scoreTree(width) {
  let base = 1
  while (base < width) base *= 2
  const count = new Int32Array(2*base), cost = new BigInt64Array(2*base)
  function better(n, c, at) {
    return n > count[at] || (n === count[at] && c < cost[at])
  }
  return {
    best() { return [count[1],cost[1]] },
    before(j) {
      // The left siblings on this path partition [0,j).
      let best = 0
      for (let p = base+j; p > 1; p >>= 1) {
        if ((p & 1) && better(count[p-1],cost[p-1],best)) best = p-1
      }
      return [count[best],cost[best]]
    },
    offer(j, n, c) {
      for (let p = base+j; p && better(n,c,p); p >>= 1) {
        count[p] = n
        cost[p] = c
      }
    }
  }
}

// Exact objective and ambiguity counts without replaying the submitted path.
// Forward and reverse visits use opposite orders, so edge IDs need no map.
function solve(a, b, {rows, k, size}) {
  const prefixRank = new Int32Array(size), prefixCost = new BigInt64Array(size)
  const forward = scoreTree(b.length), reverse = scoreTree(b.length)
  let id = 0
  for (const [i,lo,hi] of rows) {
    // Descending columns keep all earlier writes in this row out of before(j).
    for (let j = hi-1; j >= lo; j--) {
      const [n,c] = forward.before(j)
      const d = b[j]-a[i], cost = c + (d < 0n ? -d : d)
      prefixRank[id] = n+1
      prefixCost[id++] = cost
      forward.offer(j,n+1,cost)
    }
  }
  const [count,total] = forward.best()
  requireThat(count === k, '保序最优解与最大对数不符')
  const choices = new Int32Array(k)
  for (let r = rows.length-1; r >= 0; r--) {
    const [i,lo,hi] = rows[r]
    for (let j = lo; j < hi; j++) {
      const col = b.length-1-j
      const [n,c] = reverse.before(col)
      // Join the optimal prefix ending here to the best strictly later
      // suffix. Equality is necessary and sufficient for this exact edge
      // to occur at this rank in at least one globally optimal alignment.
      id--
      if (prefixRank[id]+n === k && prefixCost[id]+c === total) choices[prefixRank[id]-1]++
      const d = b[j]-a[i]
      reverse.offer(col,n+1,c+(d < 0n ? -d : d))
    }
  }
  return {total, choices}
}

function checkStrict(report, metrics, a, b, w, exact) {
  const {optimal, stability} = report
  const band = spans(a,b,w,exact)
  requireThat(report.edges === band.edges, '原始候选边数不符')
  requireThat(!exact || report.examined === band.size, '裁剪后候选边数不符')
  requireThat(optimal.count === band.k, '未达到最大配对数')
  const {total, choices} = solve(a,b,band)
  requireThat(metrics.total === total, '存在总绝对偏差更小的同长度配对')
  requireThat(optimal.total_ns === String(total), '总绝对偏差字段不符')
  const mean = band.k ? Number(total)/1e6/band.k : 0
  requireThat(optimal.distinct === band.k && optimal.reused === 0 &&
    optimal.mean === mean && ns(optimal.max,'最大偏差') === metrics.peak, '配对统计字段不符')
  if (!exact && stability === undefined) return // Original v1 reports have no stability section.
  requireThat(Array.isArray(stability?.choices) && stability.choices.length === band.k, '各名次候选数缺失或长度不符')
  let forced = 0
  for (let i = 0; i < choices.length; i++) {
    requireThat(choices[i] >= 1 && stability.choices[i] === choices[i], '第 '+(i+1)+' 对的等优候选数不符')
    if (choices[i] === 1) forced++
  }
  requireThat(stability.forced_count === forced, '必选配对数不符')
  const alt = stability.alternative
  requireThat(Array.isArray(alt) && alt.length === (forced === band.k ? 0 : band.k), '备选解缺失或长度不符')
  if (alt.length) {
    const witness = checkPairs(alt,band.k,a,b,w)
    requireThat(witness.total === total, '备选解总绝对偏差不等优')
    requireThat(alt.some(([i,j],r) => i !== optimal.pairs[r][0] || j !== optimal.pairs[r][1]), '备选解与首选解相同')
  }
}

function verify(report, strict = false) {
  requireThat(report?.mode !== 'summary', '摘要需原始输入。请用 node qa/verify-summary.mjs summary.json A.csv B.csv --unit ms，单位按实际输入调整。')
  const {mode, version, left, right, tolerance, offset, optimal} = report ?? {}
  const exact = mode === 'exact'
  requireThat(!exact || strict, 'exact 报告不含点覆盖，请加 --strict 复算。')
  if (strict) requireThat(exact ? version === 'exact-1.0' : mode === undefined && version === '1.0', '不支持的报告类型或版本')
  const a = timestamps(left, 'A')
  const b = timestamps(right, 'B', ns(offset, '偏移'))
  const w = ns(tolerance, '容差')
  requireThat(w >= 0n, '容差不能为负')
  const metrics = checkPairs(optimal?.pairs,optimal?.count,a,b,w)
  if (!exact) checkCover(report,metrics.matched,a,b,w)
  if (strict) checkStrict(report,metrics,a,b,w,exact)
  return optimal.count
}

async function selfTest() {
  const { execFileSync } = await import('node:child_process')
  const { fileURLToPath } = await import('node:url')
  const assert = await import('node:assert/strict')
  const path = name => fileURLToPath(new URL('../'+name, import.meta.url))
  const cli = (...flags) => JSON.parse(execFileSync(process.execPath, [
    path('bin/pairscope.mjs'), path('examples/rgb.csv'), path('examples/depth.csv'), '--format=json', ...flags
  ], { encoding:'utf8', windowsHide:true, timeout:15000 }))
  const sample = cli()
  assert.equal(verify(sample), 2)
  assert.equal(verify(cli('--exact'),true),2)
  await import('../web/engine.js')
  const analyze = (...args) => JSON.parse(globalThis.pairScopeAnalyze(...args))
  const empty = analyze('0', '3', 'ms', '1', '0')
  const conflict = analyze('0\n0\n5', '0', 'ns', '0', '0')
  const epoch = analyze('8800000000000000001', '8800000000000000003', 'ns', '0.000001', '-0.000001')
  assert.equal(verify(empty), 0)
  assert.equal(verify(conflict), 1)
  assert.equal(verify(epoch), 1)
  for (const r of [sample,empty,conflict,epoch]) assert.equal(verify(r,true),r.optimal.count)

  // Build a witness independently of the optional CLI exact mode. Four
  // candidates share the first rank, but only two have zero error.
  const legacy = analyze('0','0\n1','ns','0.000001','0')
  delete legacy.stability
  assert.equal(verify(legacy,true),1)
  const exact = {
    mode:'exact', version:'exact-1.0', tolerance:0.000001, offset:0,
    left:[{ns:'1'}], right:['0','1','1','2'].map(ns => ({ns})), edges:4, examined:4,
    optimal:{count:1, pairs:[[0,1,0]], distinct:1, reused:0, total_ns:'0', mean:0, max:0},
    stability:{forced_count:0, choices:[2], alternative:[[0,2,0]]}
  }
  assert.equal(verify(exact,true),1)
  assert.throws(() => verify(exact), /--strict/)
  // The original graph exceeds the cap. Its exact L1 total is odd and
  // greater than 2^53, so a Number accumulator would silently lose precision.
  const dense = JSON.parse(globalThis.pairScopeAnalyzeExact(
    '0\n'.repeat(801),'1\n'.repeat(801),'ns','86400000','86399999.999998'
  ))
  assert.equal(verify(dense,true),801)
  assert.equal(dense.edges,801*801)
  assert.equal(dense.examined,801)
  assert.equal(dense.optimal.total_ns,String(801n * 86_399_999_999_999n))

  let rejected = 0
  function reject(original, edit, message, strict = false) {
    const bad = structuredClone(original)
    edit(bad)
    assert.throws(() => verify(bad,strict), message)
    rejected++
  }
  reject(sample, r => r.optimal.count--, /配对数/)
  reject(sample, r => r.optimal.pairs[1][1] = 0, /严格保序/)
  reject(sample, r => r.cover = {a:[0,0], b:[]}, /重复索引/)
  reject(sample, r => r.cover = {a:[0], b:[]}, /覆盖大小/)
  // Both *matched* edges are covered here. The off-diagonal edge is not.
  reject(sample, r => r.cover = {a:[0], b:[1]}, /未覆盖/)
  reject(sample, r => r.left.reverse(), /倒退/)
  reject(epoch, r => r.offset = 0, /超出容差/)
  reject(epoch, r => r.optimal.pairs[0][2] = 0, /偏差与时间戳/)
  reject(conflict, r => r.unmatched.contended = [], /分类不符/)
  reject(empty, r => r.tolerance = 3, /未覆盖/)
  const worse = structuredClone(legacy)
  Object.assign(worse.optimal,{pairs:[[0,1,0.000001]], mean:0.000001, max:0.000001, total_ns:'1'})
  assert.equal(verify(worse),1) // still a maximum-cardinality matching
  assert.throws(() => verify(worse,true), /更小/)
  rejected++
  reject(legacy, r => r.optimal.total_ns = '1', /总绝对偏差字段/, true)
  reject(exact, r => r.examined--, /裁剪后/, true)
  reject(exact, r => r.edges--, /原始候选/, true)
  reject(exact, r => delete r.stability, /各名次候选数/, true)
  reject(exact, r => r.stability.choices[0]++, /等优候选数/, true)
  reject(conflict, r => r.stability.choices[0]--, /等优候选数/, true)
  reject(exact, r => r.stability.forced_count++, /必选配对/, true)
  reject(exact, r => r.stability.alternative = [], /备选解缺失/, true)
  reject(exact, r => r.stability.alternative = r.optimal.pairs, /相同/, true)
  reject(exact, r => r.stability.alternative = [[0,0,-0.000001]], /不等优/, true)
  reject(dense, r => r.stability.alternative = r.optimal.pairs, /备选解缺失/, true)
  console.log(`自检通过，8 份有效报告，拒绝了 ${rejected} 份篡改报告。默认模式${scope}${strictScope}`)
}

const args = process.argv.slice(2)
try {
  const strict = args.includes('--strict')
  if (strict) args.splice(args.indexOf('--strict'),1)
  requireThat(args.length === 1, help)
  const [file] = args
  if (file === '--self-test') await selfTest()
  else if (file === '--help' || file === '-h') console.log(help)
  else {
    const json = readFileSync(file === '-' ? 0 : file, 'utf8').replace(/^\uFEFF/, '')
    const report = JSON.parse(json)
    const count = verify(report,strict)
    if (strict) {
      const witness = report.stability ? `其中 ${report.stability.forced_count} 对必选，等优性信息一致。` : '旧报告未含稳定性字段。'
      console.log(`验证通过，最多 ${count} 对，最小总绝对偏差 ${report.optimal.total_ns} ns。${witness}${strictScope}`)
    } else console.log(`验证通过，保序匹配和候选图点覆盖大小均为 ${count}。${scope}`)
  }
} catch (error) {
  console.error('验证失败。'+error.message)
  process.exitCode = 1
}
