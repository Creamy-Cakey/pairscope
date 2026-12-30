#!/usr/bin/env node
// Independent summary-1.0 checker. No engine, graph or stored pair IDs needed.
import { strict as assert } from 'node:assert'
import { constants, open } from 'node:fs/promises'
import { parseArgs } from 'node:util'

const scope = '只核对给定输入、单位、容差和偏移下的统计结果，不验证文件来源或逐行配对。'
const usage = 'node qa/verify-summary.mjs summary.json A.csv B.csv [--unit ms]'
const help = '用法  ' + usage + '\n' +
  '      node qa/verify-summary.mjs - A.csv B.csv --unit ns    从标准输入读取摘要\n' +
  '      node qa/verify-summary.mjs --self-test\n' +
  '每份 UTF-8 文件最多 16 MiB。两轨首列为有序时间戳，共用单位 s、ms（默认）、us 或 ns。\n' + scope
const day = 86_400_000_000_000n
const limit = 16 * 1024 * 1024

function check(ok, message) {
  if (!ok) throw Error(message)
}

// Bound the actual bytes read, including piped JSON and files growing mid-read.
async function read(path, label) {
  const file = path === '-' ? null : await open(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0))
  try {
    const stat = await file?.stat()
    if (file) {
      check(stat.isFile(), label+' 必须是普通文件')
      check(stat.size <= limit, label+' 超过 16 MiB')
    }
    const chunks = []
    let size = 0
    for await (const chunk of file?.createReadStream({autoClose:false}) ?? process.stdin) {
      size += chunk.length
      check(size <= limit, label+' 超过 16 MiB')
      chunks.push(chunk)
    }
    check(!file || size === stat.size, label+' 在读取期间发生变化，请使用快照')
    try { return new TextDecoder('utf-8', {fatal:true}).decode(Buffer.concat(chunks)) }
    catch { throw Error(label+' 不是有效的 UTF-8 文件') }
  } finally { await file?.close() }
}

function stamps(text, unit, label) {
  const places = {s:9, ms:6, us:3, ns:0}[unit]
  const result = []
  let row = 0, header = false
  for (const [raw] of text.matchAll(/[^\r\n]*(?:\r\n?|\n|$)/g)) {
    row++
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const field = line.split(',', 1)[0].trim()
    const token = field.length >= 2 && field.startsWith('"') && field.endsWith('"')
      ? field.slice(1,-1).trim() : field
    if (!header && !result.length && ['timestamp','t','time','stamp'].includes(token)) {
      header = true
      continue
    }
    const where = label+' 第 '+row+' 行'
    const match = /^\+?(\d*)(?:\.(\d*))?$/.exec(token)
    check(match && (match[1] || (places && match[2])), where+' 时间戳无效')
    const whole = match[1].replace(/^0+/, ''), fraction = match[2] ?? ''
    check(whole.length + places <= 19 && !/[1-9]/.test(fraction.slice(places)), where+' 超出范围或纳秒精度')
    const value = BigInt(whole + fraction.slice(0, places).padEnd(places, '0') || '0')
    check(value <= 9_000_000_000_000_000_000n, where+' 时间戳越界')
    check(!result.length || value >= result.at(-1), where+' 时间戳倒退')
    check(result.length < 50_000, label+' 超过 50000 条')
    result.push(value)
  }
  check(result.length, label+' 没有时间戳')
  return result
}

function ns(ms, name, signed = false) {
  check(Number.isFinite(ms) && (signed || ms >= 0) && Math.abs(ms) <= 86_400_000, name+' 越界')
  const n = Math.round(ms * 1e6)
  check(n / 1e6 === ms, name+' 必须精确到整纳秒')
  return BigInt(n)
}

// Scan from the latest observations backwards. Discarding an A later than
// y+w is safe for all remaining B. Otherwise, if possible, match this B
// to the latest A: replacing the last ordered pair cannot shorten its prefix.
function count(a, b, w) {
  let i = a.length - 1, n = 0
  for (let j = b.length - 1; i >= 0 && j >= 0; j--) {
    while (i >= 0 && a[i] > b[j] + w) i--
    if (i >= 0 && a[i] >= b[j] - w) {
      i--
      n++
    }
  }
  return n
}

// For each B, the eligible A indices form a half-open interval [lo, hi).
function edges(a, b, w) {
  let lo = a.length, hi = a.length, total = 0
  for (let j = b.length - 1; j >= 0; j--) {
    while (hi && a[hi - 1] > b[j] + w) hi--
    while (lo && a[lo - 1] >= b[j] - w) lo--
    total += hi - lo
  }
  return total
}

function verify(r, a, rawB) {
  check(r?.mode === 'summary' && r.version === 'summary-1.0', '需要 summary-1.0 摘要。完整报告请用 node qa/verify.mjs')
  check(r.left_count === a.length && r.right_count === rawB.length, '轨道长度与摘要不符')
  const shift = ns(r.offset, '偏移', true), w = ns(r.tolerance, '容差')
  const b = rawB.map(x => x + shift)
  // The public Series::summary API can also produce a sparse summary on demand.
  check(r.limit === 500_000 && r.edges === edges(a,b,w), '候选数或明细上限不符')
  const n = count(a,b,w)
  check(r.count === n, '最大配对数不符')

  // Monotonicity makes two adjacent whole-nanosecond checks sufficient.
  const tight = ns(r.tight_ms, '最小容差')
  check(tight <= w && r.tight_ns === String(tight) && count(a,b,tight) === n, '最小容差不能保留原配对数或单位不符')
  const below = tight === 0n ? null : count(a,b,tight - 1n)
  check(below === null || below < n, '容差还能继续收紧')
  check(r.below_count === below, '最小容差再减 1 ns 的配对数不符')
  check(r.tight_edges === edges(a,b,tight), '最小容差下的候选数不符')

  // Recreate the complete sample grid, including a clipped day and the input window.
  const end = w === 0n ? 1_000_000n : w * 2n > day ? day : w * 2n
  const grid = new Set([w])
  for (let k = 0n; k <= 16n; k++) grid.add(end * k / 16n)
  check(Array.isArray(r.curve) && r.curve.length === grid.size, '曲线采样点数不符')
  const windows = [...grid].sort((x,y) => Number(x-y))
  r.curve.forEach((point, i) => {
    check(Array.isArray(point) && point.length === 2 && point[0] === Number(windows[i])/1e6 &&
      point[1] === count(a,b,windows[i]), '曲线第 '+(i+1)+' 点不符')
  })
}

function selfTest() {
  assert.deepEqual(stamps('t\r0,a\r\n1,b\n2,c\r', 'ns', 'A'), [0n,1n,2n])
  assert.throws(() => stamps('t\r\n2,a\r\r\n1,b', 'ns', 'B'), /第 4 行 时间戳倒退/)
  const a = stamps('\ufefftimestamp,id\r\n# A\r\n' + '"1700000000.1234567890",x\r\n'.repeat(1000), 's', 'A')
  const b = stamps('1700000000123456791\n'.repeat(501), 'ns', 'B')
  const r = {
    mode:'summary', version:'summary-1.0', left_count:1000, right_count:501,
    limit:500_000, edges:501_000, offset:-0.000001, tolerance:0.000002, count:501,
    tight_ms:0.000001, tight_ns:'1', below_count:0, tight_edges:501_000,
    curve:[0,1,2,3,4].map(i => [i/1e6, i ? 501 : 0]),
  }
  verify(r,a,b)
  verify({...r, offset:-0.000002, tight_ms:0, tight_ns:'0', below_count:null,
    curve:r.curve.map(([t]) => [t,501])},a,b)
  verify({...r, left_count:1, right_count:1, edges:0, count:0, tight_ms:0,
    tight_ns:'0', below_count:null, tight_edges:0, curve:r.curve.map(([t]) => [t,0])},[0n],[9n])
  const edits = [
    {edges:500_999}, {count:500}, {offset:0}, {tight_ns:'2'}, {tight_ns:'2',tight_ms:0.000002},
    {below_count:1}, {tight_edges:500_999}, {curve:r.curve.slice(1)},
    {curve:r.curve.map(([t]) => [t,501])},
  ]
  for (const edit of edits) assert.throws(() => verify({...r,...edit},a,b))
  assert.throws(() => verify(r,a,b.map(t => t + 1n)))
  assert.throws(() => stamps('1\n0','ms','A'), /倒退/)
  assert.throws(() => stamps('0.0000001','ms','B'), /精度/)
  console.log('自检通过，3 份有效摘要，拒绝 '+edits.length+' 份篡改摘要及 4 份异常输入。')
}

async function main() {
  const {values, positionals} = parseArgs({allowPositionals:true, options:{
    unit:{type:'string',multiple:true}, help:{type:'boolean',short:'h'}, 'self-test':{type:'boolean'},
  }})
  if (values.help) return console.log(help)
  if (values['self-test']) {
    check(!positionals.length && !values.unit, '--self-test 请单独使用')
    return selfTest()
  }
  const [path, left, right] = positionals, unit = values.unit?.[0] ?? 'ms'
  check(positionals.length === 3 && left !== '-' && right !== '-', help)
  check((values.unit?.length ?? 0) < 2 && ['s','ms','us','ns'].includes(unit), '请指定一个有效的 --unit')
  const json = await read(path, '摘要')
  let r
  try { r = JSON.parse(json) } catch { throw Error('摘要 JSON 解析失败') }
  const a = stamps(await read(left, 'A'), unit, 'A')
  const b = stamps(await read(right, 'B'), unit, 'B')
  verify(r,a,b)
  console.log('验证通过，'+r.edges+' 个候选，最多 '+r.count+' 对，最小容差 '+r.tight_ns+' ns。'+scope)
}

main().catch(error => {
  console.error('验证失败。'+error.message)
  process.exitCode = 1
})
