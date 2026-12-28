#!/usr/bin/env node
// IO and presentation only. The web app and CLI share the same compiled MoonBit engine.
import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs'
import { once } from 'node:events'
import { parseArgs } from 'node:util'

const policies = ['nearest', 'greedy', 'optimal']
const usage = 'node bin/pairscope.mjs A.csv B.csv [options]'
const help = `PairScope · 双流时间戳配对审计

用法  ${usage}
  --unit ns|us|ms|s          两路时间戳单位，默认 ms
  --tolerance MS             包含边界的非负容差，默认 4 毫秒
  --offset MS                加到 B 轨的固定偏移，默认 0 毫秒，可为负
  --format summary|json|csv  默认 summary 文本，JSON 机器可读，CSV 含三种策略
  --auto-summary             超过 500,000 个候选时自动改算最大配对数和最小容差
  --exact                    只算原窗口的最优配对，按名次裁剪，CSV 增加 rank、choices
  --fail-on-ambiguity        若存在多个等优配对，仍输出报告并返回 1
  --fail-on-reuse            若最近邻复用了 B 轨记录，仍输出报告并返回 1
  -h, --help                 显示帮助

输入为 UTF-8 文本，时间戳按非降序放在首列。每个文件最多 16 MiB、
50,000 条记录。CSV 输出原始纳秒时间戳和带符号的 B + 偏移 − A 毫秒差。
默认超过候选上限时返回 2。启用 --auto-summary 后，仅在超限时切换到摘要模式。
摘要不含逐行明细，JSON 标记为 mode="summary"。此时 CSV 或 --fail-on-reuse
仍返回 2，避免将未执行的复用检查误判为通过。
--exact 与 --auto-summary、--fail-on-reuse 互斥。摘要不能判断等优解，要求检查时返回 2。
退出码  0 正常    1 命中复用或歧义检查    2 参数、输入或运行错误

示例  node bin/pairscope.mjs examples/rgb.csv examples/depth.csv --offset -1 --format csv
      node bin/pairscope.mjs A.csv B.csv --auto-summary --format json
      node bin/pairscope.mjs A.csv B.csv --exact --format json | node qa/verify.mjs --strict -
`

function options(argv) {
  // Node 20's strict parseArgs requires an equals sign before negative numbers.
  const args = []
  for (let i=0; i<argv.length; i++) {
    const key = argv[i]
    if (key === '--') { args.push(...argv.slice(i)); break }
    if ((key === '--offset' || key === '--tolerance') && /^-[.\d]/.test(argv[i+1])) {
      args.push(key+'='+argv[++i])
    } else args.push(key)
  }
  const { values, positionals, tokens } = parseArgs({args, allowPositionals:true, tokens:true, options:{
    unit: {type:'string', default:'ms'},
    tolerance: {type:'string', default:'4'},
    offset: {type:'string', default:'0'},
    format: {type:'string', default:'summary'},
    'auto-summary': {type:'boolean'},
    exact: {type:'boolean'},
    'fail-on-ambiguity': {type:'boolean'},
    'fail-on-reuse': {type:'boolean'},
    help: {type:'boolean', short:'h'},
  }})
  const seen = new Set()
  for (const t of tokens) if (t.kind === 'option') {
    if (seen.has(t.name)) throw Error('重复参数 --'+t.name)
    seen.add(t.name)
  }
  if (values.help) return { help:true }
  if (values.exact && (values['auto-summary'] || values['fail-on-reuse'])) {
    throw Error('--exact 仅生成最优配对，不能与 --auto-summary 或 --fail-on-reuse 同用。')
  }
  if (positionals.length !== 2) throw Error('需要两个时间戳文件。用法  '+usage)
  if (!['summary','json','csv'].includes(values.format)) throw Error('--format 可选 summary、json 或 csv。')
  if (!['ns','us','ms','s'].includes(values.unit)) throw Error('--unit 可选 ns、us、ms 或 s。')
  return { ...values, files:positionals }
}

function input(path, label) {
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0))
  try {
    const info = fstatSync(fd)
    if (!info.isFile()) throw Error(label+' 轨需要普通文件。')
    if (info.size > 16*1024*1024) throw Error(label+' 轨文件超过 16 MiB，请提取时间戳列或分段导入。')
    // A growing log must not evade the size bound or yield a truncated last row.
    const buf = Buffer.alloc(info.size+1)
    let pos=0
    while (pos<buf.length) {
      const n = readSync(fd,buf,pos,buf.length-pos,null)
      if (!n) break
      pos+=n
    }
    if (pos!==info.size) throw Error(label+' 轨文件大小在读取时改变，请先保存快照。')
    try { return new TextDecoder('utf-8',{fatal:true}).decode(buf.subarray(0,pos)) }
    catch { throw Error(label+' 轨文件不是有效的 UTF-8 文本。') }
  } finally { closeSync(fd) }
}

// A millisecond is 10^6 ns. Avoid scientific notation for one-nanosecond deltas.
const decimal = x => x.toFixed(6).replace(/\.?0+$/, '')

// The threshold preserves cardinality only. Individual pair identities may change.
function detailHint(r) {
  return r.tight_edges<=r.limit
    ? `改用 --tolerance ${decimal(r.tight_ms)} 可生成明细并保留 ${r.count} 对，具体配对可能变化。`
    : `保留 ${r.count} 对所需的最小容差下仍有 ${r.tight_edges} 个候选，无法仅靠收紧容差保留该数量并生成明细。`
}

function summary(report) {
  if (report.mode==='summary') {
    const r=report
    return [
      `PairScope  mode=summary  A=${r.left_count}  B=${r.right_count}`,
      `candidates=${r.edges}  limit=${r.limit}  max_pairs=${r.count}`,
      `tolerance_ms=${decimal(r.tolerance)}  b_offset_ms=${decimal(r.offset)}`,
      `tight_ns=${r.tight_ns}  tight_ms=${decimal(r.tight_ms)}  tight_candidates=${r.tight_edges}`,
      `pairs_at_tight_minus_1ns=${r.below_count ?? '-'}`,
      '候选数超过明细上限。未生成逐行配对或检查最近邻复用。',
      '如只需原窗口的最优配对，可将 --auto-summary 换为 --exact 尝试精确裁剪。',
      detailHint(r),
      '',
    ].join('\n')
  }
  const {left,right,edges,tolerance,offset} = report
  const lines = [
    `PairScope  A=${left.length}  B=${right.length}  candidates=${edges}  tolerance_ms=${decimal(tolerance)}  b_offset_ms=${decimal(offset)}`,
    'policy     pairs  distinct_B  reused  unmatched_A  unused_B  mean_abs_ms  max_abs_ms',
  ]
  if (report.mode==='exact') lines[0]+='  mode=exact  examined='+report.examined
  for (const name of report.mode==='exact' ? ['optimal'] : policies) {
    const p=report[name]
    const fields=[p.count,p.distinct,p.reused,left.length-p.count,right.length-p.distinct,
      p.count ? Number(p.mean.toPrecision(7)) : '-', p.count ? decimal(p.max) : '-']
    const widths=[6,10,6,11,8,11,10]
    lines.push(name.padEnd(8)+'  '+fields.map((v,i)=>String(v).padStart(widths[i])).join('  '))
  }
  const forced=report.stability.forced_count
  lines.push(`optimal_total_ns=${report.optimal.total_ns}  forced=${forced}  ambiguous=${report.optimal.count-forced}`)
  return lines.join('\n')+'\n'
}

function* csv(report) {
  const exact=report.mode==='exact'
  yield 'policy,a_line,a_ns,b_line,b_ns,delta_ms,b_uses,status,tolerance_ms,b_offset_ms'+(exact?',rank,choices':'')+'\r\n'
  const {left,right}=report
  const tol=decimal(report.tolerance), shift=decimal(report.offset)
  for (const name of exact ? ['optimal'] : policies) {
    let rank=0
    const byLeft=new Array(left.length), uses=new Uint32Array(right.length)
    for (const pair of report[name].pairs) {
      byLeft[pair[0]]=pair
      uses[pair[1]]++
    }
    for (const [i,a] of left.entries()) {
      const pair=byLeft[i], j=pair?.[1], b=right[j]
      const status=!pair ? 'unmatched_a' : uses[j]>1 ? 'reuse' : 'matched'
      const row=[name,a.line,a.ns,b?.line,b?.ns,pair ? decimal(pair[2]) : '',uses[j],status,tol,shift]
      if (exact) {
        if (pair) row.push(rank+1,report.stability.choices[rank++])
        else row.push('','')
      }
      yield row.join(',')+'\r\n'
    }
    for (const [j,b] of right.entries()) if (!uses[j]) {
      yield [name,'','',b.line,b.ns,'',0,'unused_b',tol,shift].join(',')+(exact?',,':'')+'\r\n'
    }
  }
}

async function main() {
  const opts=options(process.argv.slice(2))
  if (opts.help) { process.stdout.write(help); return }
  const a=input(opts.files[0],'A'), b=input(opts.files[1],'B')
  await import('../web/engine.js')
  const analyze=opts.exact ? globalThis.pairScopeAnalyzeExact :
    opts['auto-summary'] ? globalThis.pairScopeAnalyzeAuto : globalThis.pairScopeAnalyze
  if (!analyze) throw Error('请运行 node tools/build.mjs 重新构建配对引擎。')
  const json=analyze(a,b,opts.unit,opts.tolerance,opts.offset)
  const report=JSON.parse(json)
  if (report.error) throw Error(report.error)
  // Reject unsupported requests before writing anything to a downstream pipe.
  if (report.mode==='summary' && (opts.format==='csv' || opts['fail-on-reuse'] || opts['fail-on-ambiguity'])) {
    throw Error(`候选数 ${report.edges} 超过 ${report.limit}。摘要模式无法输出 CSV 或执行 --fail-on-reuse、--fail-on-ambiguity。`+detailHint(report))
  }
  if (opts.format==='csv') {
    let chunk=''
    for (const row of csv(report)) {
      chunk+=row
      if (chunk.length>=65536) {
        if (!process.stdout.write(chunk)) await once(process.stdout,'drain')
        chunk=''
      }
    }
    if (chunk) process.stdout.write(chunk)
  } else process.stdout.write(opts.format==='json' ? json+'\n' : summary(report))
  if (opts['fail-on-reuse'] && report.nearest.reused>0) process.exitCode=1
  if (opts['fail-on-ambiguity'] && report.stability.forced_count<report.optimal.count) process.exitCode=1
}

function fail(error) {
  process.exitCode=2
  process.stderr.write('pairscope: '+error.message+'\n')
}
process.stdout.on('error',fail)
main().catch(fail)
