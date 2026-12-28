// End-to-end tests. Exercise the public CLI via real pipes from a different cwd.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const root=fileURLToPath(new URL('../',import.meta.url))
const cli=join(root,'bin','pairscope.mjs')
const sample=['rgb','depth'].map(x=>join(root,'examples',x+'.csv'))
const work=mkdtempSync(join(tmpdir(),'pairscope-cli-'))
const paths=[]
after(()=>{
  for (const p of paths) unlinkSync(p)
  rmdirSync(work)
})
function fixture(name,data) {
  const path=join(work,name)
  writeFileSync(path,data,{flag:'wx'})
  paths.push(path)
  return name
}
function invoke(args,code=0) {
  const p=spawnSync(process.execPath,[cli,...args],{
    cwd:work, encoding:'utf8', timeout:15000, windowsHide:true, maxBuffer:4*1024*1024,
  })
  if (p.error) throw p.error
  assert.equal(p.status,code,JSON.stringify(args)+'\n'+p.stderr)
  if (code===2) {
    assert.equal(p.stdout,'')
    assert.match(p.stderr,/^pairscope: .+/)
    assert.doesNotMatch(p.stderr,/\n\s+at /)
    return p.stderr
  }
  assert.equal(p.stderr,'')
  return p.stdout
}

test('help without input files',()=>{
  const help=invoke(['--help'])
  assert.match(help,/--fail-on-reuse/)
  assert.match(help,/--auto-summary/)
  assert.match(help,/mode="summary"/)
  assert.equal(invoke(['-h']),help)
})
test('defaults match explicit settings, summary separates reuse and greedy loss',()=>{
  const summary=invoke(sample)
  assert.equal(summary,invoke([...sample,'--unit','ms','--tolerance','4','--offset','0','--format','summary']))
  assert.match(summary,/^nearest\s+2\s+1\s+1\s+0\s+1\b/m)
  assert.match(summary,/^greedy\s+1\s+1\s+0\s+1\s+1\b/m)
  assert.match(summary,/^optimal\s+2\s+2\s+0\s+0\s+0\b/m)
})
test('CI exit 1 preserves machine-readable output and depends only on nearest reuse',()=>{
  const json=invoke([...sample,'--format=json','--fail-on-reuse'],1)
  assert.equal(json,invoke(['--format','json',...sample]))
  const r=JSON.parse(json)
  assert.equal(r.nearest.reused,1)
  assert.deepEqual(r.optimal.pairs,[[0,0,3],[1,1,3]])
  assert.equal(r.optimal.total_ns,'6000000')
  assert.match(invoke([...sample,'--tolerance','0','--fail-on-reuse']),/^nearest\s+0\s+0\s+0\b/m)
})
test('CSV covers original rows, signed lag, reused, unmatched and unused frames',()=>{
  const rows=invoke([...sample,'--format','csv']).trimEnd().split('\r\n')
  assert.equal(rows.length,9)
  assert.equal(rows[0],'policy,a_line,a_ns,b_line,b_ns,delta_ms,b_uses,status,tolerance_ms,b_offset_ms')
  assert.ok(rows.every(row=>row.split(',').length===10))
  assert.ok(rows.includes('nearest,3,4000000,2,3000000,-1,2,reuse,4,0'))
  assert.ok(rows.includes('nearest,,,3,7000000,,0,unused_b,4,0'))
  assert.ok(rows.includes('greedy,2,0,,,,,unmatched_a,4,0'))
  assert.ok(rows.includes('optimal,3,4000000,3,7000000,3,1,matched,4,0'))
})
test('nanosecond resolution at epoch scale, negative offset and leading-dash filename',()=>{
  const a=fixture('轨道 A.csv','\ufefftimestamp,image\r\n# note\r\n1700000000123456789,a\r\n')
  const b=fixture('--B.csv','1700000000123456791,b\n')
  const opts=['--unit','ns','--format','csv','--tolerance','0.000001']
  const csv=invoke([...opts,'--offset','-0.000001','--',a,b])
  assert.equal(csv,invoke([...opts,'--offset=-0.000001','--',a,b]))
  assert.match(csv,/optimal,3,1700000000123456789,1,1700000000123456791,0\.000001,1,matched,0\.000001,-0\.000001/)
})
test('invalid, duplicate and missing options return 2 with no partial stdout',()=>{
  for (const args of [[],[sample[0]],[...sample,'extra'],...[
    ['--unknown'],['--format','xml'],['--unit','days'],['--offset'],
    ['--tolerance','-1'],['--offset','1e3'],['--unit','s','--unit','ns'],
    ['--fail-on-reuse=true'],['--auto-summary=false'],['--auto-summary','--auto-summary'],
  ].map(flags=>[...sample,...flags])]) invoke(args,2)
})
test('missing file, directory, malformed UTF-8, oversized input and clock rollback',()=>{
  const b=sample[1]
  invoke(['missing.csv',b],2)
  invoke(['.',b],2)
  const broken=fixture('bad.csv',Buffer.from([48,44,255,10]))
  assert.match(invoke([broken,b],2),/UTF-8/)
  const large=fixture('oversized.csv',Buffer.alloc(16*1024*1024+1,32))
  assert.match(invoke([large,b],2),/16 MiB/)
  const inverted=fixture('backwards.csv','time\n4\n1\n')
  assert.match(invoke([inverted,b],2),/第 3 行.*倒退/)
})
test('CSV flushes beyond pipe capacity without losing the last record',()=>{
  const x=fixture('many.csv',Array.from({length:1200},(_,i)=>i).join('\n'))
  const rows=invoke([x,x,'--tolerance','0','--format','csv','--fail-on-reuse']).trimEnd().split('\r\n')
  assert.equal(rows.length,3601)
  assert.equal(rows.at(-1),'optimal,1200,1199000000,1200,1199000000,0,1,matched,0,0')
})
test('opting in preserves complete reports, CSV, reuse checks and input errors below the limit',()=>{
  for (const format of ['summary','json','csv']) {
    const args=[...sample,'--format',format,'--fail-on-reuse']
    assert.equal(invoke([...args,'--auto-summary'],1),invoke(args,1))
  }
  const bad=[...sample,'--tolerance','-1']
  assert.equal(invoke([...bad,'--auto-summary'],2),invoke(bad,2))
})
test('exactly 500,000 candidates still produce details, one more requires opt-in',()=>{
  // At B offset −1 ns the last records differ by 1 ns. All other edges have zero lag.
  const a=fixture('dense-a.csv','0\n'.repeat(1000)+'100\n')
  const b=fixture('dense-b.csv','1\n'.repeat(500)+'102\n')
  const files=[a,b,'--unit','ns','--offset','-0.000001']
  const full=JSON.parse(invoke([...files,'--auto-summary','--format=json','--tolerance','0','--fail-on-reuse'],1))
  assert.equal(full.edges,500000)
  assert.equal(full.optimal.pairs.length,500)
  assert.equal(full.nearest.reused,999)
  const dense=[...files,'--tolerance','0.000002']
  assert.match(invoke([...dense,'--format=json'],2),/500000/)
  const auto=[...dense,'--auto-summary']
  const r=JSON.parse(invoke([...auto,'--format=json']))
  assert.equal(r.mode,'summary')
  assert.equal(r.version,'summary-1.0')
  assert.deepEqual([r.edges,r.count,r.tight_ns,r.tight_edges,r.below_count],[500001,501,'1',500001,500])
  for (const key of ['left','right','nearest','greedy','optimal','cover']) assert.ok(!(key in r))
  const text=invoke(auto)
  assert.match(text,/mode=summary  A=1001  B=501/)
  assert.match(text,/candidates=500001  limit=500000  max_pairs=501/)
  assert.match(text,/tolerance_ms=0\.000002  b_offset_ms=-0\.000001/)
  assert.match(text,/tight_ns=1  tight_ms=0\.000001  tight_candidates=500001/)
  assert.match(text,/pairs_at_tight_minus_1ns=500/)
  assert.doesNotMatch(text,/^nearest|^optimal/m)
  assert.match(text,/仍有 500001 个候选/)
  // invoke(...,2) also checks stdout is empty, so a failed reuse gate never emits success data.
  assert.match(invoke([...auto,'--format=csv'],2),/500001.*CSV/)
  assert.match(invoke([...auto,'--format=json','--fail-on-reuse'],2),/500001.*--fail-on-reuse/)
})
test('a narrower feasible window recovers details without reducing the maximum count',()=>{
  const a=fixture('ramp.csv',Array.from({length:800},(_,i)=>i*10).join('\n'))
  const b=fixture('lag.csv',Array.from({length:800},(_,i)=>i*10+1).join('\n'))
  const args=[a,b,'--unit','ns','--auto-summary']
  const report=invoke([...args,'--format=json'])
  const verify=(input,status)=>{
    const p=spawnSync(process.execPath,[join(root,'qa','verify-summary.mjs'),'-',a,b,'--unit','ns'],
      {cwd:work,encoding:'utf8',timeout:15000,windowsHide:true,input})
    if(p.error)throw p.error
    assert.equal(p.status,status,p.stderr)
    return status?p.stderr:p.stdout
  }
  assert.match(verify(report,0),/640000.*800.*1 ns/)
  assert.match(verify(JSON.stringify({...JSON.parse(report),tight_edges:801}),1),/候选数/)
  const info=invoke(args)
  assert.match(info,/candidates=640000  limit=500000  max_pairs=800/)
  assert.match(info,/tight_ns=1  tight_ms=0\.000001  tight_candidates=800/)
  assert.match(info,/pairs_at_tight_minus_1ns=0/)
  const recommendation=info.match(/--tolerance ([\d.]+)/)?.[1]
  assert.equal(recommendation,'0.000001')
  const retried=invoke([...args,'--tolerance',recommendation,'--fail-on-reuse'])
  assert.match(retried,/^optimal\s+800\s+800\s+0\s+0\s+0\b/m)
})
test('maximum input counts all 2.5 billion candidates and distinguishes undefined lower window',()=>{
  const file=fixture('max.csv','0\n'.repeat(50000))
  const text=invoke([file,file,'--auto-summary','--tolerance','0'])
  assert.match(text,/candidates=2500000000  limit=500000  max_pairs=50000/)
  assert.match(text,/tight_ns=0  tight_ms=0  tight_candidates=2500000000/)
  assert.match(text,/pairs_at_tight_minus_1ns=-/)
})
test('exact recovers the original tolerance and distinguishes equal-score paths',()=>{
  const a=fixture('trigger.csv','timestamp\n0\n10\n20\n')
  const b=fixture('camera.csv','timestamp\n0\n9\n11\n20\n')
  const args=[a,b,'--tolerance','1']
  const checked=[...args,'--fail-on-ambiguity']
  const full=JSON.parse(invoke([...checked,'--format=json'],1))
  const exact=JSON.parse(invoke([...checked,'--exact','--format=json'],1))
  assert.equal(exact.mode,'exact')
  assert.equal(exact.version,'exact-1.0')
  for (const k of ['greedy','nearest','curve','cover']) assert.ok(!(k in exact))
  assert.deepEqual(exact.stability,full.stability)
  assert.deepEqual(exact.optimal,full.optimal)
  assert.deepEqual(exact.stability.choices,[1,2,1])
  assert.equal(exact.stability.forced_count,2)
  assert.equal(exact.stability.alternative[1][2],-exact.optimal.pairs[1][2])
  const rows=invoke([...checked,'--exact','--format=csv'],1).trimEnd().split('\r\n')
  assert.ok(rows.every(row=>row.split(',').length===12))
  assert.match(rows[2],/,2,2$/)
  assert.match(rows.at(-1),/unused_b,1,0,,$/)
  assert.match(invoke([...args,'--exact']),/forced=2  ambiguous=1/)
  assert.match(invoke([...sample,'--fail-on-ambiguity','--exact']),/forced=2  ambiguous=0/)
})
test('no silent fallback from exact matching and no unchecked CI gate',()=>{
  for (const flag of ['--auto-summary','--fail-on-reuse']) invoke([...sample,'--exact',flag],2)
  const a=fixture('short.csv','0\n'.repeat(1000))
  const b=fixture('long.csv','0\n'.repeat(1500))
  assert.match(invoke([a,b,'--exact','--format=json'],2),/501000/)
  assert.match(invoke([a,b,'--auto-summary','--fail-on-ambiguity'],2),/--fail-on-ambiguity/)
  const result=JSON.parse(invoke([a,a,'--exact','--format=json','--fail-on-ambiguity']))
  assert.deepEqual([result.edges,result.examined,result.optimal.count],[1000000,1000,1000])
})
