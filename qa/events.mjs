// Public event contract. Execute from an unrelated directory, without
// importing the solver, its parser or a test-only copy of the CLI.
import {test, after} from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtempSync, writeFileSync, unlinkSync, rmdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

const cli=fileURLToPath(new URL('../bin/events.mjs',import.meta.url))
const cwd=mkdtempSync(join(tmpdir(),'pairscope-events-'))
const files=[]
function fixture(name,content) {
  const path=join(cwd,name)
  writeFileSync(path,content,{flag:'wx'})
  files.push(path)
  return name
}
after(()=>{
  for (const path of files) unlinkSync(path)
  rmdirSync(cwd)
})
function invoke(args,input='',code=0) {
  const p=spawnSync(process.execPath,[cli,...args],{
    cwd,input,encoding:'utf8',timeout:30000,windowsHide:true,maxBuffer:8*1024*1024
  })
  if(p.error)throw p.error
  assert.equal(p.status,code,JSON.stringify(args)+' '+p.stderr)
  if(!code)assert.equal(p.stderr,'')
  else assert.match(p.stderr,/^events: .+/)
  return p
}
const batch=trials=>{
  const text=invoke(['--batch'],trials.map(t=>JSON.stringify(t)).join('\r\n')).stdout
  assert(text.endsWith('\n'))
  const reports=text.trimEnd().split('\n').map(s=>JSON.parse(s))
  assert.equal(reports.length,trials.length)
  return reports
}
const empty=fixture('empty.csv','')
const reference=fixture('reference.csv','\ufefftime,name\r\n# calibration\r\n10,privateA\r\n\r\n20\r\n30\r\n')
const detections=fixture('triggers.csv','0\n9,privateB\n10\n# note\n19\n40')
const trigger=[reference,detections,'--unit','tick','--tolerance','1']
const one={reference:'1',detections:'1',tolerance:'0'}

test('trigger audit reports original lines, false alarms and missed events without raw labels',()=>{
  const raw=invoke(trigger).stdout
  assert.equal(raw,invoke([...trigger,'--format=json','--offset','0']).stdout)
  assert.doesNotMatch(raw,/privateA|privateB|reference\.csv|calibration/)
  assert.deepEqual(JSON.parse(raw),{
    version:'events-1.0',distance_unit:'tick',tolerance:'1',offset:'0',reference:3,detections:5,
    tp:2,fp:3,fn:1,precision:2/5,recall:2/3,f1:1/2,p50_signed:'-1',p95_absolute:'1',forced_count:2,
    pairs:[[3,3,'0',1],[5,5,'-1',1]],missed:[6],contested:[2],outside:[1,6]
  })
  const report=invoke([...trigger,'--format','text']).stdout
  assert.match(report,/TP=2 FP=3 FN=1.*contested FP=1/)
  assert.match(report,/precision=0.4000.*recall=0.6667.*F1=0.5000/)
  assert.match(report,/signed p50=-1.*absolute p95=1.*tick/)
})

test('CR-only records count as events with or without a header',()=>{
  for (const header of ['', 'timestamp,tag\r']) {
    const a=fixture(header?'header.csv':'plain.csv',header+'0,a\r1,b\r2,c')
    const b=fixture(header?'mixed.csv':'mixed2.csv','0\n1\r\n2')
    const r=JSON.parse(invoke([a,b,'--unit','tick','--tolerance','0']).stdout)
    assert.deepEqual([r.reference,r.tp,r.f1],[3,3,1])
    assert.deepEqual(r.pairs.map(p=>p[0]),header?[2,3,4]:[1,2,3])
  }
})

test('empty, missing and invalid recordings are distinct',()=>{
  const quiet=invoke([empty,empty,'--tolerance=0','--format=text']).stdout
  assert.match(quiet,/precision=—.*recall=—.*F1=—/)
  assert.match(quiet,/signed p50=—.*absolute p95=—/)
  const invalid=fixture('bad.csv',Buffer.from([48,44,255]))
  const backwards=fixture('backwards.csv','time\n2\n1')
  const oversized=fixture('oversized.csv',Buffer.alloc(16*1024*1024+1,32))
  for (const path of ['missing.csv',invalid,'.',backwards,oversized]) {
    assert.equal(invoke([empty,path,'--tolerance','0'],'',2).stdout,'')
  }
  const [silent,miss,falseAlarm]=batch([
    {...one,reference:'# quiet',detections:'timestamp\n'},
    {...one,detections:''}, {...one,reference:''}
  ])
  assert.deepEqual([silent.f1,miss.f1,falseAlarm.f1],[null,0,0])
  assert.deepEqual([miss.precision,miss.recall,falseAlarm.precision,falseAlarm.recall],[null,0,0,null])
  assert.deepEqual([miss.missed,falseAlarm.outside],[[1],[1]])
})

test('a 1 ns event at epoch scale agrees across units, separate negative offset and option terminator',()=>{
  const a=fixture('轨道 A.csv','8800000000000000001')
  const b=fixture('--B.csv','8800000000000000003')
  const opts=['--unit','ns','--tolerance','0.000001']
  const raw=invoke([...opts,'--offset','-0.000001','--',a,b]).stdout
  assert.equal(invoke([...opts,'--offset=-0.000001','--',a,b]).stdout,raw)
  const r=JSON.parse(raw)
  assert.deepEqual(r.pairs,[[1,1,'1',1]])
  assert.deepEqual([r.distance_unit,r.offset,r.tolerance],['ns','-1','1'])
  const streams=['ns','us','ms','s'].map((unit,i)=>{
    const stamp=last=>{
      const s='880000000000000000'+last
      return i ? s.slice(0,-3*i)+'.'+s.slice(-3*i) : s
    }
    return {reference:stamp('1'),detections:stamp('3'),unit,tolerance:'0.000001',offset:'-0.000001'}
  })
  for (const result of batch(streams))assert.deepEqual(result,r)
})

test('the CLI rejects duplicate, missing and incompatible arguments with no result',()=>{
  assert.match(invoke(['-h']).stdout,/--batch/)
  for (const args of [[],[reference,detections],['--batch',reference],['--batch','--unit','ms'],
    ...[['--format','csv'],['--tolerance','5'],['--offset','0.5'],['--anything'],['extra']].map(x=>[...trigger,...x])])
    assert.equal(invoke(args,'',2).stdout,'')
})

test('JSONL preserves trial boundaries and rejects malformed or lossy records',()=>{
  assert.match(invoke(['--batch'],'',2).stderr,/Empty batch/)
  for(const wrong of ['null','[]','{}','\n','{','{"reference":"sensitive",}',...[
    {...one,tolerance:0},{...one,reference:1},{...one,detections:[]},{...one,offset:null},
    {...one,unit:'seconds'},{...one,extra:'x'},{...one,unit:'tick',reference:'0.5'},
    {...one,reference:'0\n'.repeat(50001)},{...one,detections:'1\n0'}
  ].map(x=>JSON.stringify(x))]) {
    const p=invoke(['--batch'],wrong,2)
    assert.equal(p.stdout,'')
    assert.match(p.stderr,/trial 1/)
    assert.doesNotMatch(p.stderr,/sensitive/)
  }
  const second=invoke(['--batch'],JSON.stringify(one)+'\n{\n'+JSON.stringify(one),2)
  assert.match(second.stderr,/trial 2.*invalid JSON/)
  // A streamed prefix can already be on stdout. The caller must discard
  // that prefix, and the third trial must never be emitted.
  assert(second.stdout.trim().split('\n').length<=1)
  const reports=batch([{...one,detections:''},{...one,reference:''},one])
  assert.deepEqual(reports.map(r=>r.tp),[0,0,1])
})

test('JSONL rejects invalid UTF-8 inside ignored payloads without breaking split characters',()=>{
  const trial=JSON.stringify(one), before=Buffer.from(trial+'\r\n{"reference":"0,')
  const after=Buffer.from('","detections":"0","tolerance":"0"}\n'+trial)
  for (const bytes of [[0xff],[0xc0,0xaf],[0xed,0xa0,0x80],[0xf0,0x9f]]) {
    const p=invoke(['--batch'],Buffer.concat([before,Buffer.from(bytes),after]),2)
    assert.match(p.stderr,/trial 2: invalid UTF-8/)
    assert.equal(p.stdout.trim().split('\n').length,1)
    assert.equal(JSON.parse(p.stdout).tp,1)
  }
  const truncated=Buffer.concat([Buffer.from(trial+'\n'),Buffer.from([0xe4,0xb8])])
  assert.match(invoke(['--batch'],truncated,2).stderr,/trial 2: invalid UTF-8/)
  const large=JSON.stringify({...one,reference:'1,'+'触发'.repeat(50000)})
  const mixed=invoke(['--batch'],large+'\r'+trial+'\r\n'+large+'\n').stdout
  assert.deepEqual(mixed.trim().split('\n').map(s=>JSON.parse(s).tp),[1,1,1])
})

// Exhaustively enumerate increasing index lists without a DP or pruning.
// At most C(10,5) = 252 paths per case. Keep all tied optima by row ID.
function oracle(a,b,w) {
  let best=-1,cost=Infinity,paths=[]
  function next(i,j,path,sum) {
    const k=path.length
    if (k>best || (k===best && sum<cost)) {best=k;cost=sum;paths=[]}
    if (k===best && sum===cost)paths.push(path)
    for(let u=i;u<a.length;u++)for(let v=j;v<b.length;v++) {
      const d=b[v]-a[u]
      if(Math.abs(d)<=w)next(u+1,v+1,[...path,[u+1,v+1,String(d)]],sum+Math.abs(d))
    }
  }
  next(0,0,[],0)
  return paths
}

test('512 seeded trials: all tied optima, contested and missing lines, signed and absolute quantiles',()=>{
  let seed=0x391bcf
  const rand=n=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)>>>8)%n
  function stream() {
    let t=rand(4)
    return Array.from({length:rand(6)},()=>t+=rand(3))
  }
  const trials=Array.from({length:512},()=>({a:stream(),b:stream(),w:rand(4),shift:rand(7)-3}))
  assert(trials.some(({a})=>new Set(a).size<a.length))
  const reports=batch(trials.map(({a,b,w,shift})=>({
    reference:a.join('\n'),detections:b.join('\n'),unit:'tick',tolerance:String(w),offset:String(shift)
  })))
  const sorted=xs=>xs.sort((x,y)=>x-y)
  for (const [index,r] of reports.entries()) {
    const {a,b:raw,w,shift}=trials[index],b=raw.map(x=>x+shift)
    const paths=oracle(a,b,w),k=paths[0].length
    const witness=JSON.stringify(r.pairs.map(p=>p.slice(0,3)))
    assert(paths.some(p=>JSON.stringify(p)===witness),'nonoptimal witness in trial '+index)
    const choices=paths[0].map((_,i)=>new Set(paths.map(p=>JSON.stringify(p[i]))).size)
    assert.deepEqual(r.pairs.map(p=>p[3]),choices)
    assert.equal(r.forced_count,choices.filter(n=>n===1).length)
    const missed=a.map((_,i)=>i+1).filter(i=>!r.pairs.some(p=>p[0]===i))
    const free=b.map((_,j)=>j+1).filter(j=>!r.pairs.some(p=>p[1]===j))
    const nearby=j=>a.some(x=>Math.abs(x-b[j-1])<=w)
    assert.deepEqual(r.missed,missed)
    assert.deepEqual(r.contested,free.filter(nearby))
    assert.deepEqual(r.outside,free.filter(j=>!nearby(j)))
    assert.deepEqual([r.tp,r.fp,r.fn],[k,b.length-k,a.length-k])
    assert.equal(r.precision,b.length?k/b.length:null)
    assert.equal(r.recall,a.length?k/a.length:null)
    assert.equal(r.f1,a.length+b.length?2*k/(a.length+b.length):null)
    const deltas=r.pairs.map(p=>Number(p[2]))
    assert.equal(r.p50_signed,k?String(sorted(deltas)[Math.ceil(.50*k)-1]):null)
    assert.equal(r.p95_absolute,k?String(sorted(deltas.map(Math.abs))[Math.ceil(.95*k)-1]):null)
  }
})
