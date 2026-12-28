'use strict'
// Optional high-volume cross-check. Compare every possible winner in bounded
// multi-dropout cases. Large tick scales stress BigInt and signed offsets.
require('../web/engine.js')
const assert=require('node:assert/strict')
let seed=0x900134
const rand=m=> ((seed=(Math.imul(seed,1664525)+1013904223)>>>0)>>>8)%m
const absolute=x=>x<0n?-x:x
const day=86400000000000n, limit=9000000000000000000n
function ms(q){return (q<0n?'-':'')+String(absolute(q)/1000000n)+'.'+String(absolute(q)%1000000n).padStart(6,'0')}
function generate(n){ let a=rand(4);return Array.from({length:n},()=>a+=rand(8)) }
const stats={attempt:0,samecapacity:0,unbalanced:0,wide:0,paths:0,selected:0,cert:0,miss:0,anti:0,unknown:0,nearMax:0,negativeOff:0}
// Symbolic integer grid DP. Include edges by inclusive threshold; represent
// every maximum chain explicitly, even if a cheaper prefix currently exists.
function collect(a,b,t) {
 let n=a.length,m=b.length, g=Array.from({length:n+1},()=>new Uint8Array(m+1)), edges=0
 let ds=a.flatMap(x=>b.map(y=>Math.abs(y-x)))
 for(let i=n-1;i>=0;i--)for(let j=m-1;j>=0;j--){
  let feasible=ds[i*m+j]<=t
  edges+=+feasible
  g[i][j]=Math.max(g[i+1][j],g[i][j+1],feasible?1+g[i+1][j+1]:0)
 }
 let winner=g[0][0]
 let paths=[]
 function walk(i,j,left,path){
  if(paths.length>500)return
  if(!left){paths.push(path);return}
  for(let x=i;x<n;x++)for(let y=j;y<m;y++) {
   if(ds[x*m+y]<=t && g[x+1][y+1]===left-1) walk(x+1,y+1,left-1,[...path,x*m+y])
  }
 }
 if(edges>16)walk(0,0,winner,[])
 return {ds,edges,winner,paths}
}
function check(a,b,t,j,iter) {
 stats.attempt++
 const n=a.length,m=b.length,o=collect(a,b,t+j)
 if(o.edges<=16||o.paths.length>500||o.winner<3) return
 if(o.winner!==collect(a,b,t-j).winner)return
 if(o.winner<Math.min(n,m)) stats.unbalanced++
 stats.samecapacity++
 stats.paths+=o.paths.length
 const winners=[]
 const weights=new Float64Array(o.ds.length)
 for(const y of o.paths){
  let model=0
  for(let c=0;c<weights.length;c++) weights[c]=o.ds[c]+j>t?Infinity:o.ds[c]+j
  for(let c of y)model+=(weights[c]=Math.max(0,o.ds[c]-j))
  if(!o.paths.some(path=>{let sum=0;for(const c of path)sum+=weights[c];return sum<model}))winners.push(y)
 }
 assert(winners.length>0)
 let scale=1n, base=200n,offset=BigInt(rand(32)-16)
 if(iter%3===0){
   scale=day/BigInt(t+j)
   base=limit-220n*scale-day
   offset=iter%2?day:-day
   stats.nearMax++
 }else if(iter%3===1){base=limit-day-500n;offset=iter%2?day:-day}
 if(offset<0n)stats.negativeOff++
 let args=[a.map(x=>base+scale*BigInt(x)).join('\n'),b.map(y=>base+scale*BigInt(y)-offset).join('\n'),'ns',ms(BigInt(t)*scale),ms(offset),ms(BigInt(j)*scale),'']
 const r=JSON.parse(pairScopeMargins(...args))
 assert(!r.error,JSON.stringify({a,b,t,j,args,error:r.error}))
 const cost=p=>p.reduce((s,id)=>s+o.ds[id],0)
 const nom=o.paths.filter(p=>p.every(c=>o.ds[c]<=t))
 const val=Math.min(...nom.map(cost))
 assert.equal(r.total_ns,String(BigInt(val)*scale))
 if(r.guard.includes('exchange') && r.decided.includes(false))stats.wide++
 for(let i=0;i<r.rows.length;i++){
  stats.selected++
  const [u,v,d,margin]=r.rows[i],id=(u-1)*m+v-1
  assert.equal(d,String(BigInt(b[v-1]-a[u-1])*scale))
  const alt=Math.min(...nom.filter(p=>!p.includes(id)).map(cost))
  assert.equal(margin,alt===Infinity?null:String(BigInt(alt-val)*scale))
  const must=winners.every(p=>p.includes(id))
  if(r.certified[i])stats.cert++
  if(must && !r.certified[i])stats.miss++
  if(!r.decided[i])stats.unknown++
  else if(!r.certified[i])stats.anti++
  assert(!r.certified[i] || r.decided[i])
  if(r.decided[i] && must!==r.certified[i]) {
   console.log('BUG',JSON.stringify({a,b,t,j,i,id,r,must,winners:winners.slice(0,3)}));process.exit(1)
  }
 }
}
for(let i=0;i<32000;i++) {
 let n=4+rand(6),m=n+2+rand(4)
 let a=generate(n), b=generate(m), t=4+rand(27),j=1+rand(Math.min(4,t))
 if(i%2===1)[a,b]=[b,a]
 check(a,b,t,j,i)
}
assert(stats.samecapacity>20000 && stats.selected>100000 && stats.paths>2000000)
console.log(stats)
