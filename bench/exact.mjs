// Each case starts with more than half a million candidates. The timer
// includes MoonBit parsing + alignment + JSON round trip. Verification is
// run separately on the actual output. No disk, network or timing thresholds.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { performance } from 'node:perf_hooks'
import '../web/engine.js'

const verifier=fileURLToPath(new URL('../qa/verify.mjs',import.meta.url))
const zeros=n=>'0\n'.repeat(n)
const result=[]
function run(name,a,b,tolerance,expected) {
  let raw,r
  const samples=[]
  for (let i=0;i<4;i++) {
    const start=performance.now()
    raw=globalThis.pairScopeAnalyzeExact(a,b,'ns',tolerance,'0')
    r=JSON.parse(raw)
    if (i>0) samples.push(performance.now()-start)
    assert.equal(r.mode,'exact',r.error)
    assert.deepEqual([r.edges,r.examined,r.optimal.count,r.stability.forced_count,r.optimal.total_ns],expected)
  }
  execFileSync(process.execPath,[verifier,'--strict','-'],{input:raw,windowsHide:true,timeout:60000})
  result.push({name,edges:r.edges,examined:r.examined,count:r.optimal.count,forced:r.stability.forced_count,
    total_ns:r.optimal.total_ns,bytes:Buffer.byteLength(raw),median_ms:+samples.sort((a,b)=>a-b)[1].toFixed(2)})
}

const n=50000, a=zeros(n)
run('equal', a,a,'0',[n*n,n,n,n,'0'])
// No shared timestamp at either end. A length-only diagonal bound would
// still have to consider hundreds of millions of cells here.
run('partial overlap',zeros(5000)+'10\n'.repeat(45000),'10\n'.repeat(45000)+'20\n'.repeat(5000),'0',
    [2025000000,45000,45000,45000,'0'])
// A 9-sample imbalance allows a block of 10 alternatives at each rank.
run('wide ties', a,zeros(n-9),'0',[n*(n-9),10*(n-9),n-9,0,'0'])
// Maximum aggregate residual, beyond the integer precision of a double.
run('day apart', a,'86400000000000\n'.repeat(n),'86400000',
    [n*n,n,n,n,'4320000000000000000'])
// Just one more sample of slack leaves >500k viable edges. Refuse before
// enumeration, with no truncation or partial solution.
const denied=JSON.parse(globalThis.pairScopeAnalyzeExact(a,zeros(n-10),'ns','0','0'))
assert.match(denied.error,/549890/)
assert(!denied.optimal)
console.log(JSON.stringify({node:process.version,platform:process.platform,arch:process.arch,
  warmups:1,measured:3,result,guard:'549890 rejected'},null,2))
