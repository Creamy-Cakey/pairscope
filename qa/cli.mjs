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
  assert.match(invoke(['--help']),/--fail-on-reuse/)
  assert.equal(invoke(['-h']),invoke(['--help']))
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
    ['--fail-on-reuse=true'],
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
