#!/usr/bin/env node
// Independent, linear-time certificate checker. Normal verification needs only
// Node and a JSON report. The engine is used only to produce self-test inputs.
import { readFileSync } from 'node:fs'

const scope = '仅证明报告中时间戳和参数下的最大配对数，不证明 L1 总偏差最小。'
const help = `用法  node qa/verify.mjs report.json
      node qa/verify.mjs -              从标准输入读取
      node qa/verify.mjs --self-test    用 CLI 报告验证正常和篡改样例
${scope}`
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

function verify(report) {
  requireThat(report?.mode !== 'summary', '摘要需原始输入。请用 node qa/verify-summary.mjs summary.json A.csv B.csv --unit ms，单位按实际输入调整。')
  const { left, right, tolerance, offset, optimal, cover, unmatched } = report ?? {}
  const a = timestamps(left, 'A')
  const b = timestamps(right, 'B', ns(offset, '偏移'))
  const w = ns(tolerance, '容差')
  requireThat(w >= 0n, '容差不能为负')

  // Lower bound. A strictly increasing list of K feasible pairs realizes K.
  requireThat(Array.isArray(optimal?.pairs) && optimal.pairs.length === optimal.count &&
    optimal.count <= Math.min(a.length, b.length), '声明的配对数与配对记录不符')
  const matched = new Uint8Array(a.length)
  let lastA = -1, lastB = -1
  for (const pair of optimal.pairs) {
    requireThat(Array.isArray(pair) && pair.length === 3, '配对记录格式错误')
    const [i, j, delta] = pair
    requireThat(index(i, a.length) && index(j, b.length), '配对索引越界')
    requireThat(i > lastA && j > lastB, '配对必须严格保序且一对一')
    const d = b[j] - a[i]
    requireThat(d >= -w && d <= w, '配对超出容差')
    requireThat(d === ns(delta, '配对偏差'), '配对偏差与时间戳不符')
    matched[i] = 1
    lastA = i
    lastB = j
  }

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
  requireThat(edges === report.edges, '候选边数与时间窗口不符')
  return optimal.count
}

async function selfTest() {
  const { execFileSync } = await import('node:child_process')
  const { fileURLToPath } = await import('node:url')
  const assert = await import('node:assert/strict')
  const path = name => fileURLToPath(new URL('../'+name, import.meta.url))
  const sample = JSON.parse(execFileSync(process.execPath, [
    path('bin/pairscope.mjs'), path('examples/rgb.csv'), path('examples/depth.csv'), '--format=json'
  ], { encoding:'utf8', windowsHide:true, timeout:15000 }))
  assert.equal(verify(sample), 2)
  await import('../web/engine.js')
  const analyze = (...args) => JSON.parse(globalThis.pairScopeAnalyze(...args))
  const empty = analyze('0', '3', 'ms', '1', '0')
  const conflict = analyze('0\n0\n5', '0', 'ns', '0', '0')
  const epoch = analyze('8800000000000000001', '8800000000000000003', 'ns', '0.000001', '-0.000001')
  assert.equal(verify(empty), 0)
  assert.equal(verify(conflict), 1)
  assert.equal(verify(epoch), 1)

  let rejected = 0
  function reject(original, edit, message) {
    const bad = structuredClone(original)
    edit(bad)
    assert.throws(() => verify(bad), message)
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
  console.log(`自检通过，4 份有效报告，拒绝了 ${rejected} 份篡改报告。${scope}`)
}

const args = process.argv.slice(2)
try {
  requireThat(args.length === 1, help)
  const [file] = args
  if (file === '--self-test') await selfTest()
  else if (file === '--help' || file === '-h') console.log(help)
  else {
    const json = readFileSync(file === '-' ? 0 : file, 'utf8').replace(/^\uFEFF/, '')
    const count = verify(JSON.parse(json))
    console.log(`验证通过，保序匹配和候选图点覆盖大小均为 ${count}。${scope}`)
  }
} catch (error) {
  console.error('验证失败。'+error.message)
  process.exitCode = 1
}
