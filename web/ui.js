// The matching, parsing, scoring and tolerance sweep all run in the same MoonBit engine as the CLI.
"use strict";
(() => {
const $ = id => document.getElementById(id);
const methods = {nearest:"独立最近邻",greedy:"误差贪心",optimal:"保序最优"};
const samples = {
  get dense() {
    // 10 kHz with a deterministic 1–12 µs phase lag. Narrowing to 12 µs
    // makes only diagonal edges feasible, without losing a single sample.
    const stamps = f => Array.from({length:10000},(_,i)=>f(i)).join("\n");
    return {left:stamps(i=>i*100),right:stamps(i=>i*100+1+i%12),unit:"us",tol:"3"};
  },
  reuse:{left:"0\n4",right:"3\n7",unit:"ms",tol:"4"},
  ties:{left:"0\n10\n20",right:"0\n9\n11\n20",unit:"ms",tol:"1"},
  offset:{left:"timestamp\n0\n10\n20\n30\n40\n50\n60\n70",right:"timestamp\n3\n13\n23\n33\n43\n53\n63\n73",unit:"ms",tol:"2"},
  gap:{left:"0\n33.333\n66.667\n100\n133.333\n166.667\n200\n233.333\n266.667\n300\n333.333\n366.667\n400\n433.333\n466.667\n500",
       right:"0.501\n31.236\n65.613\n100.45\n165.15\n203.517\n234.627\n267.118\n300.802\n334.215\n365.967\n398.971\n499.231",unit:"ms",tol:"3"}
};
let sample = "reuse", policy = "nearest", filter = "all", page = 0, rowPage = 0, pageSize = 8;
let outside = new Set();
let report, source, data, timer, pageMax, rows = [], byA = [], uses = [], nudge = 1;
const tableSize = 12, bound = 86400000;
const clamp = (v,lo,hi) => Math.max(lo,Math.min(hi,v));
const plain = v => Math.abs(v)<1e-12 ? "0" : v.toFixed(6).replace(/\.?0+$/,"");
const fmt = v => Math.abs(v)>=1e6 ? v.toExponential(2) : Math.abs(v)>0 && Math.abs(v)<.001 ? v.toExponential(1) : String(Number(v.toFixed(3)));
const signed = v => (v>0 ? "+" : "") + fmt(v);
const exact = v => Number.isInteger(v) ? String(v) : plain(v);
// L1 totals may exceed the JS safe integer range. Place the decimal point
// directly in the nanosecond string and keep all six fractional digits.
function totalLabel(ns) {
  if(ns.length<7)return ns+" ns";
  const fraction=ns.slice(-6).replace(/0+$/,"");
  return ns.slice(0,-6)+(fraction?"."+fraction:"")+" ms";
}
const msStr = v => plain(Math.round(v*1e6)/1e6);
function issue(id,message) {
  const el=$(id); el.hidden=!message; el.textContent=message || "";
}
const group = n => n.toLocaleString("en-US");
const isSummary = () => report?.mode==="summary";
const isExact = () => report?.mode==="exact";
// The summary was computed on the very same samples and parameters. Keep
// it separate, so the exact JSON is identical to the CLI's native output.
let exactBase=null, choice=0, diffPage=0, diffs=[], optionsByA=[];
const capacity = () => isExact()?exactBase:report;
const isComparing = () => policy==="optimal" && diffs.length>0;
const pairCount = () => isSummary() ? report.count : report.optimal.count;
let active=null, located=-1, rangeBase=4;
function invalidate() {
  popup(false);
  for(const id of ["export","tight","restore","exact","back"])$(id).disabled=true;
}
function stopAnalysis() {
  if(active) active.cancel();
  $("busy").hidden=true;
  $("report").setAttribute("aria-busy","false");
}
// One disposable worker per large request. The same offline engine is used
// without network reads. Superseded work is terminated, never queued.
function runWorker(args,solver) {
  const source="("+window.pairScopeInstall.toString()+")();\n"+
    "self.onmessage = e => self.postMessage(self."+solver+"(...e.data));";
  const url=URL.createObjectURL(new Blob([source],{type:"text/javascript"}));
  let worker;
  try {worker=new Worker(url)} finally {URL.revokeObjectURL(url)}
  $("busy").hidden=false;
  $("report").setAttribute("aria-busy","true");
  return new Promise((resolve,reject)=>{
    function finish(raw,error) {
      worker.terminate();
      if(active?.worker!==worker)return;
      active=null;
      $("busy").hidden=true;
      $("report").setAttribute("aria-busy","false");
      if(error)reject(error);else resolve(raw);
    }
    active={worker,cancel:()=>finish(null)};
    worker.onmessage=e=>finish(e.data);
    worker.onerror=e=>{e.preventDefault();finish(null,Error("后台计算未完成，请重试或分段导入。"))};
    try {worker.postMessage(args)} catch(e){finish(null,e)}
  });
}
async function analyze(input,tolerance,offset,exactOnly=false) {
  stopAnalysis();
  invalidate();
  const solver=exactOnly?"pairScopeAnalyzeExact":"pairScopeAnalyzeAuto";
  if (typeof window[solver]!=="function") throw Error("请将新版 MoonBit 引擎 engine.js 放在页面同一目录。");
  if (!tolerance.trim() || !offset.trim()) throw Error("请填写匹配容差和 B 轨偏移。");
  const args=[input.left,input.right,input.unit,tolerance,offset];
  let pending;
  if (input.left.length + input.right.length > 1800 && window.Worker) {
    // Some local viewers block creation of blob: workers.
    try {pending=runWorker(args,solver)} catch { /* use the synchronous engine */ }
  }
  const raw=pending ? await pending : window[solver](...args);
  if(raw===null)return null;
  const result=JSON.parse(raw);
  if (result.error) throw Error(result.error);
  return result;
}
function showSummary() {
  const r=report;
  const recover=r.tight_edges<=r.limit;
  rows=[];byA=[];uses=[];outside.clear();data=null;
  for(const el of ["diagram","rows","finding"])$(el).replaceChildren();
  $("max-pairs").textContent=group(r.count);
  $("capacity-note").textContent="每帧最多使用一次，保持两路原有顺序。";
  $("retention").innerHTML=[["A",r.left_count],["B",r.right_count]].map(([track,n])=>
    '<div class="track"><b>'+track+'</b><div><i style="width:'+100*r.count/n+'%"></i></div>'+
    '<span>'+group(r.count)+' / '+group(n)+' 帧</span></div>').join("");
  $("now-window").textContent=msStr(r.tolerance)+" ms";
  $("min-window").textContent=msStr(r.tight_ms)+" ms";
  $("now-edges").textContent=group(r.edges)+" 个候选组合";
  $("min-edges").textContent=group(r.tight_edges)+" 个候选组合";
  $("below").textContent=r.below_count===null?"仅使用校正后时间完全相同的记录也能达到最大配对数。":
    "比最小容差再少 1 ns，最多只能配 "+group(r.below_count)+" 对，减少 "+group(r.count-r.below_count)+" 对。";
  $("route-title").textContent=recover?"如何查看配对明细？":"最小容差下仍超限，可尝试原容差求解";
  $("route-note").textContent="保持原容差，先排除无法达到最大配对数的组合。剩余候选不超过 50 万个即可求解。"+
    (recover?"也可收紧容差，配对数量不变，具体帧可能改变。":"");
  issue("exact-note","");
  $("exact").disabled=false;
  $("restore").hidden=!recover;
  $("restore").disabled=!recover;
  updateTight();drawCurve();
}
function ready(res) {
  if(report!==res) {
    clearLocation();choice=diffPage=0;diffs=[];optionsByA=[];
    exactBase=res.mode==="exact"?report:null;
    // A witness may differ in several places. The full rank counts can
    // include additional ambiguous positions shared by both witnesses.
    res.stability?.alternative.forEach(([a,b],k)=>{
      const p=res.optimal.pairs[k];
      if(a!==p[0]||b!==p[1])diffs.push(k);
    });
  }
  report=res; issue("error",""); $("report").hidden=false; $("export").disabled=false;
  const summary=isSummary();
  $("summary").hidden=!summary;
  for(const id of ["timeline","details","csv"])$(id).hidden=summary;
  $("strategies").hidden=summary||isExact();
  $("exact-info").hidden=!isExact();
  $("json-label").textContent=summary?"配对容量摘要":isExact()?"保序最优结果":"完整审计结果";
  if(isExact()){
    $("back").disabled=false;
    $("pruning").textContent="保持 ±"+msStr(report.tolerance)+" ms，候选从 "+group(report.edges)+
      " 个减至 "+group(report.examined)+" 个，配成 "+group(report.optimal.count)+" 对。";
  }
  const left=report.left,right=report.right;
  $("locate").hidden=summary||left.length<=tableSize;
  const duplicates=a=>a.reduce((n,s,i)=>n+Number(i>0&&a[i-1].ns===s.ns),0);
  const duplicate=summary?0:duplicates(left)+duplicates(right);
  $("source").textContent=(sample==="input"?"本地导入":"模拟数据")+"　A 轨 "+group(report.left_count??left.length)+" 帧　B 轨 "+group(report.right_count??right.length)+" 帧　"+group(report.edges)+" 个候选对"+(duplicate?"　"+duplicate+" 个重复时间戳":"");
  setRange();
  if(summary)showSummary();else updatePolicy();
  if (sample==="offset") $("nudge-note").textContent=report.offset===-3?"偏移已抵消示例中的 3 ms 延迟。":"B 轨晚了 3 ms。把偏移设为 −3 试试。";
  else if(sample==="dense")$("nudge-note").textContent="示例每 100 μs 采样一次，B 轨晚 1 至 12 μs。";
  else $("nudge-note").textContent="正值让 B 轨向右移，负值向左移。";
}
function setRange() {
  const base=rangeBase;
  const max=Math.min(bound,Math.max(base===0?1:base*2,report.tolerance));
  nudge=Math.max(.000001,Math.min(1000,10**Math.floor(Math.log10(max/4))));
  $("less").title="−"+plain(nudge)+" ms"; $("more").title="+"+plain(nudge)+" ms";
  $("range").max=msStr(max); $("range").step="any"; $("range").value=msStr(report.tolerance);
  $("range").style.setProperty("--percent",(report.tolerance*100/max)+"%");
  $("range-max").textContent=fmt(max)+" ms";
}
async function load(key,override) {
  clearTimeout(timer);timer=null;
  const input=override || samples[key];
  try {
    const res=await analyze(input,input.tol,"0");
    if(!res)return false;
    source=input;sample=key;policy=key==="ties"?"optimal":"nearest";filter="all";page=rowPage=0;rangeBase=res.tolerance;
    if (override) {samples.input=override;$("custom").hidden=false}
    $("example").value=key;
    $("tol").value=input.tol;$("offset").value="0";
    ready(res);return true;
  } catch(e) {
    $("example").value=sample;
    if(report && !$("error").textContent)ready(report);
    issue(override ? "import-error" : "error",e.message);
    if(!report)$("source").textContent="请检查输入数据或计算引擎。";
    return false;
  }
}
async function recompute(applyTight=false) {
  clearTimeout(timer);timer=null;
  if(!source)return;
  $("example").value=sample;
  try {
    const res=await analyze(source,$("tol").value,$("offset").value);
    if(!res)return;
    if(applyTight){
      policy="optimal";filter="all";rowPage=page=0;
      if(res.tolerance>0 && res.tolerance<rangeBase/20)rangeBase=res.tolerance;
    }
    ready(res);
  }
  catch(e) {
    issue("error",e.message+"　下方保留上一次有效结果。");
    $("export").disabled=$("tight").disabled=true;
  }
}
function schedule() {
  clearTimeout(timer);stopAnalysis();invalidate();
  timer=setTimeout(recompute,report&&report.edges>60000?120:45);
}
function switchPolicy(id) {
  if (isSummary() || isExact() || !(id in methods)) return;
  choice=diffPage=0;
  policy=id;rowPage=located<0?0:Math.floor(located/tableSize);updatePolicy();
}
function updatePolicy() {
  data=choice ? {...report.optimal,pairs:report.stability.alternative} : report[policy];
  outside=new Set(report.unmatched?.outside||[]);
  byA=new Array(report.left.length);uses=new Int32Array(report.right.length);
  optionsByA=new Uint32Array(report.left.length);
  data.pairs.forEach((p,k)=>{
    byA[p[0]]=p;uses[p[1]]++;
    if(policy==="optimal")optionsByA[p[0]]=report.stability.choices[k];
  });
  updateChoices();
  const n=report.left.length;
  if(!isExact())for(const btn of $("strategies").children) {
    const key=btn.dataset.policy, r=report[key], missed=report.optimal.count-r.count;
    const tie=key==="optimal"&&diffs.length;
    const tag=tie ? "有多个解" : r.reused ? "复用 "+r.reused+" 次" : missed>0 ? "少配 "+missed+" 帧" : r.count===0 ? "暂无配对" : r.count===n ? "全部独立" : "独立 "+r.distinct+" 帧";
    const badge=tie ? "choice" : r.reused||missed>0 ? "warn" : !r.count ? "idle" : "";
    btn.setAttribute("aria-pressed",String(policy===key));
    btn.innerHTML='<span class="title"><i class="radio"></i>'+methods[key]+'</span><span class="tag '+badge+'">'+tag+'</span>'+
      '<span class="stats"><b>'+r.count+'</b><span class="slash">/</span><span class="den">'+n+'</span><span class="suffix"> 对</span></span>'+
      '<span class="metric"><span class="mean">平均</span>偏差 <b>'+(r.count?fmt(r.mean)+" ms":"—")+'</b></span>';
    btn.setAttribute("aria-label",methods[key]+"，"+r.count+" 对，独立 B 帧 "+r.distinct+"，"+tag+(r.count?"，平均绝对偏差 "+fmt(r.mean)+" 毫秒":""));
  }
  if(!isExact())$("strategies").classList.toggle("big",n>999||Object.keys(methods).some(key=>report[key].mean>999));
  updateTight();draw();describe();showRows(true);
}
function updateTight() {
  const btn=$("tight"), count=pairCount(), stats=capacity();
  btn.hidden=!Number.isFinite(stats.tight_ms);
  if(btn.hidden)return;
  const value=msStr(stats.tight_ms)+" ms";
  const tight=stats.tight_ms===report.tolerance;
  const applied=tight&&(isSummary()||policy==="optimal");
  const label=!count?"暂无配对，请调整偏移或放宽容差。":
    tight?"可配 "+count+" 对，已是最小容差 "+value:
    "仍可配 "+count+" 对，容差最小可设为 "+value;
  const action=stats.tight_edges>stats.limit?"应用 "+value+"，仍显示摘要。":"切换至保序最优，并应用 "+value+"。具体配对可能改变。";
  btn.disabled=!count||applied||$("export").disabled;
  btn.classList.toggle("idle",!count);
  btn.title=btn.disabled?"":action;
  btn.setAttribute("aria-label",label+(btn.disabled?"":"。"+action));
  btn.innerHTML="<span>"+label+"</span>"+(count?'<svg aria-hidden="true" class="ico"><use href="#i-'+(applied?"check":"right")+'"/></svg>':"");
}
function describe() {
  const n=report.left.length,o=report.optimal.count;
  const g=report.greedy?.count, r=report.nearest;
  let title,body,action="",warn=false;
  if (!data.count) {
    title="当前窗口内没有候选对";warn=true;
    body=sample==="offset"?"B 轨固定晚 3 ms。尝试将 B 轨偏移改为 −3 ms，让两轨对齐。":"请核实时间单位和两路起点，或尝试放宽容差。";
  } else if(data.reused) {
    warn=true;
    const j=uses.findIndex(x=>x>1),kind=uses.reduce((v,x)=>v+Number(x>1),0);
    title=kind===1?"B"+(j+1)+" 被使用了 "+uses[j]+" 次":kind+" 个 B 帧被重复使用";
    body=data.count+" 条连线只对应 "+data.distinct+" 个独立 B 帧。要求一帧只用一次时，最多能配 "+o+" 对。";
    action="optimal";
  } else if(policy==="greedy" && g<o) {
    title="先挑误差最小的帧，少配了 "+(o-g)+" 对";warn=true;
    body="较早选中的帧占用了其他候选。当前配成 "+g+" 对，保持时间顺序也可以配成 "+o+" 对。";action="optimal";
  } else if(policy==="optimal") {
    title=isComparing()?"两套方案都配成 "+group(o)+" 对，绝对偏差总和均为 "+totalLabel(data.total_ns):
      "保序最优解唯一，"+group(o)+" 对均为必选";
    body=isComparing()?"紫色配对可在其他最优方案中替换。仅凭时间戳无法判断哪帧对应同一事件。":
      (o>g?"比贪心多配 "+(o-g)+" 对。":"")+"在配对数最多的保序方案中，绝对偏差总和最小，为 "+totalLabel(data.total_ns)+"。";
    if(n>o && report.unmatched) body+=" 未配对的 A 帧中，"+report.unmatched.outside.length+" 帧在窗口内无候选，"+report.unmatched.contended.length+" 帧的候选已被占用。";
    if(isExact())body+=" 仅计算保序最优，未比较最近邻和贪心。";
    if(r?.reused) action="nearest";
  } else {
    title="共配对 "+data.count+" 帧，没有复用";
    body=data.count===o?"本次配对数达到保序最优的数量。最大绝对偏差为 "+fmt(data.max)+" ms。":"保序最优可配 "+o+" 对，建议核查冲突。";
    if(data.count!==o) action="optimal";
  }
  if(policy!=="optimal" && diffs.length) {
    body+=" 保序最优有多个等价方案。";action="optimal";
  }
  $("finding").classList.toggle("warn",warn);
  $("finding").innerHTML='<svg class="ico"><use href="#i-'+(warn?"dot":"check")+'"/></svg><div><strong>'+title+'</strong><p>'+body+
    (action?' <button data-show="'+action+'">查看'+methods[action]+' →</button>':"")+'</p></div>';
}
function updateChoices() {
  const compare=isComparing();
  $("changeable").hidden=$("decision").hidden=!compare;
  if(!compare && filter==="changeable")filter="all";
  $("match-key").textContent=policy==="optimal"?"必选":"配对";
  $("special-key").hidden=!compare && policy!=="nearest";
  $("special-key").textContent=compare?"可替换":"复用";
  $("special-key").classList.toggle("choice",compare);
  if(!compare)return;
  const {alternative,choices,forced_count}=report.stability;
  const rank=diffs[diffPage];
  $("stability").textContent=group(forced_count)+" 对必选 · "+group(data.count-forced_count)+" 对可替换";
  pager("differences",diffs.length,diffPage);
  const partial=diffs.length<data.count-forced_count || choices[rank]>2;
  $("compare-note").textContent="第 "+group(rank+1)+" 对有 "+group(choices[rank])+" 种选法。"+
    (partial?"下方只展示其中两套完整方案。":"点选下方两套方案，比较"+(diffs.length>1?"它们的 "+group(diffs.length)+" 处差异。":"整条时间线。"));
  for(const btn of $("options").children) {
    const other=Number(btn.dataset.choice);
    const [i,j,error]=other?alternative[rank]:report.optimal.pairs[rank];
    btn.setAttribute("aria-pressed",String(choice===other));
    btn.title="查看整套方案。此处 A 轨第 "+report.left[i].line+" 行，对应 B 轨第 "+report.right[j].line+" 行。";
    btn.innerHTML='<span>'+(other?"方案二":"方案一")+'</span><b>A'+(i+1)+' → B'+(j+1)+
      '</b><em>'+(error>0?"+":"")+exact(error)+' ms</em>';
  }
}
function compareAt(index,which) {
  if(!isComparing() || isSummary())return;
  diffPage=clamp(index,0,diffs.length-1);choice=which;
  const pair=(choice?report.stability.alternative:report.optimal.pairs)[diffs[diffPage]];
  clearLocation();filter="all";
  located=pair[0];page=Math.floor(located/pageSize);rowPage=Math.floor(located/tableSize);
  if(!$("locate").hidden)$("line").value=report.left[located].line;
  updatePolicy();
}
function pager(id,pages,index) {
  const el=$(id);el.hidden=pages<=1;
  el.querySelector("span").textContent=(index+1)+" / "+pages;
  el.querySelector(".prev").disabled=index<=0;
  el.querySelector(".next").disabled=index>=pages-1;
}
function lowerBound(list,twiceNs) {
  let l=0,h=list.length;
  while(l<h){const m=(l+h)>>1;if(2n*BigInt(list[m].ns)<twiceNs)l=m+1;else h=m}
  return l;
}
function range(a,b) {return Array.from({length:Math.max(0,b-a)},(_,i)=>i+a)}
function segment(width) {
  const L=report.left,R=report.right,first=located>=0?located:page*pageSize;
  const count=Math.max(2,Math.min(12,Math.floor((width-40)/67)));
  pageSize=count;pageMax=Math.ceil(L.length/count);
  page=clamp(Math.floor(first/count),0,pageMax-1);pager("pages",pageMax,page);
  const from=page*count,to=Math.min(L.length,from+count);
  const a=range(from,to), chosen=new Set(a.map(i=>byA[i]?.[1]).filter(x=>x!=null));
  const twiceOffset=2n*BigInt(Math.round(report.offset*1e6));
  const boundary=i=>lowerBound(R,BigInt(L[i-1].ns)+BigInt(L[i].ns)-twiceOffset);
  const lo=from===0?0:boundary(from);
  const hi=to===L.length?R.length:boundary(to);
  let partial=false;
  if(hi-lo<=count)range(lo,hi).forEach(j=>chosen.add(j));
  else {
    partial=true;
    for(let i=0;i<count;i++)chosen.add(lo+Math.round((hi-lo-1)*i/(count-1)));
  }
  const b=Array.from(chosen).sort((i,j)=>i-j);
  $("axis-caption").textContent=(pageMax>1?"A"+(from+1)+"–A"+to+" · ":"")+"相对时间 ms"+(from>0||partial||pageMax>1?" · 局部视图":"")+(partial?" · B 轨抽样":"");
  $("axis-caption").title="时间原点 "+report.origin_ns+" ns。B 轨已叠加偏移。"+(partial?"已保留当前页的匹配，其他帧抽样显示。":"");
  return {a,b};
}
function layout(ids,points,start,end) {
  if(!ids.length)return {pos:new Map(),cluster:false};
  const gap=Math.min(49,(end-start)/Math.max(1,ids.length-1));
  let cluster=false;
  const xs=ids.map(i=>points(i));
  for(let k=1;k<xs.length;k++) if(xs[k]-xs[k-1]<gap) {
    cluster=true;xs[k]=xs[k-1]+gap;
  }
  xs[xs.length-1]=Math.min(xs[xs.length-1],end);
  for(let k=xs.length-2;k>=0;k--)xs[k]=Math.min(xs[k],xs[k+1]-gap);
  return {pos:new Map(ids.map((id,k)=>[id,xs[k]])),cluster};
}
function draw() {
  if(isSummary()){drawCurve();return}
  if(!report||!$("diagram").clientWidth)return;
  $("hint").hidden=true;
  const host=$("diagram"),w=host.clientWidth,h=host.clientHeight;
  const small=w<480;
  const {a,b}=segment(w), L=report.left, R=report.right;
  // Subtract before converting large nanosecond stamps to floating point. On
  // late pages the first visible point can be months away from the origin.
  const offset=BigInt(Math.round(report.offset*1e6));
  const ns=(isA,id)=>BigInt((isA?L:R)[id].ns)+(isA?0n:offset);
  const lo=b.length&&ns(false,b[0])<ns(true,a[0])?ns(false,b[0]):ns(true,a[0]);
  const hi=b.length&&ns(false,b.at(-1))>ns(true,a.at(-1))?ns(false,b.at(-1)):ns(true,a.at(-1));
  const origin=BigInt(report.origin_ns),delta=lo-origin;
  const local=Math.abs(Number(delta))>100*Math.max(1,Number(hi-lo));
  const base=local?lo:origin;
  if(local)$("axis-caption").textContent+=" · 本段零点 "+lo+" ns";
  const time=(isA,id)=>Number(ns(isA,id)-base)/1e6;
  const vals=[...a.map(i=>time(true,i)),...b.map(j=>time(false,j))];
  let t0=Math.min(...vals),t1=Math.max(...vals);
  if(t0===t1){t0-=.5;t1+=.5}
  const x0=small?48:66,x1=w-(small?28:42),y1=small?46:50,y2=h-(small?68:72);
  const x=t=>x0+(t-t0)/(t1-t0)*(x1-x0);
  const A=layout(a,i=>x(time(true,i)),x0,x1),B=layout(b,j=>x(time(false,j)),x0,x1);
  const grid=Math.max(2,Math.floor((x1-x0)/(small?60:75)));
  const raw=(t1-t0)/grid,unit=10**Math.floor(Math.log10(raw)),step=[1,2,2.5,5,10].find(v=>v*unit>=raw)*unit||raw;
  let buf='<svg role="group" aria-label="A 轨到 B 轨配对，悬停或用 Tab 查看原始行号与偏差" viewBox="0 0 '+w+' '+h+'">';
  const text=(px,y,s,cls="",anchor="middle")=>'<text x="'+px+'" y="'+y+'" class="'+cls+'" text-anchor="'+anchor+'">'+s+'</text>';
  const line=(px,y,to,z,c,attrs="")=>'<line x1="'+px+'" y1="'+y+'" x2="'+to+'" y2="'+z+'" stroke="'+c+'" '+attrs+'/>';
  const circle=(px,y,r,fill,attrs="")=>'<circle cx="'+px+'" cy="'+y+'" r="'+r+'" fill="'+fill+'" '+attrs+'/>';
  const labelX=small?14:20;
  let tickEnd=-Infinity;
  for(let k=0;k<=grid+1;k++){
    const t=(Math.ceil(t0/step-1e-8)+k)*step;if(t>t1+step*1e-6)break;
    const px=x(t);
    const tick=Math.abs(t)<1e-8?"0":step<.001||Math.abs(t)>=1e6?Number(t.toPrecision(5)).toString():fmt(t);
    const d=tick.length*3.7;
    buf+=line(px,y1-15,px,h-26,"#d8e5e4",'stroke-dasharray="3 4"');
    if(px-d>tickEnd+5&&px+d<=w){buf+=text(px,h-7,tick);tickEnd=px+d}
  }
  buf+=line(x0-10,h-24,x1+10,h-24,"#d4dfdf");
  for (const [name,y] of [["A",y1],["B",y2]]) {
    buf+=line(x0-10,y,x1+10,y,"#b9cecb",'stroke-width="1.6"');
    buf+='<rect x="'+(labelX-12)+'" y="'+(y-12)+'" width="24" height="24" rx="7" fill="#235052"/>'+text(labelX,y+5,name,"badge");
  }
  if(A.cluster||B.cluster) $("axis-caption").textContent+=" · 密集点已错开";
  const focus=(from,to,tooltip)=>'<g class="focusable" tabindex="0" role="img" data-a="'+from+'" data-b="'+to+'" aria-label="'+tooltip.replaceAll("\n","，")+'" data-info="'+tooltip+'">';
  let values=[];
  for(const i of a) {
    const pair=byA[i]; if(!pair)continue;
    const [,j,error]=pair, p=A.pos.get(i),q=B.pos.get(j),hot=uses[j]>1;
    const flexible=optionsByA[i]>1;
    const color=hot?"#d8612c":flexible?"#7054b5":"#048275";
    const path="M"+p+" "+y1+" C"+p+" "+(y1+(y2-y1)*.4)+" "+q+" "+(y2-(y2-y1)*.4)+" "+q+" "+y2;
    const info="A"+(i+1)+" → B"+(j+1)+"　Δt "+(error>0?"+":"")+exact(error)+" ms\n原始行号　"+L[i].line+" → "+R[j].line+
      (flexible?"\n可替换，该位置有 "+group(optionsByA[i])+" 种选法":"");
    buf+=focus(i,j,info)+'<path class="link" d="'+path+'" stroke-width="2.6" stroke="'+color+'" fill="none"/><path d="'+path+'" stroke-width="14" stroke="transparent" fill="none"/></g>';
    if(a.length<=(small?3:7))values.push([(p+q)/2,signed(error),hot,flexible]);
  }
  let previous=-Infinity;
  for(const [px,delta,hot,flexible] of values.sort((a,b)=>a[0]-b[0])){
    const label=delta+" ms",half=label.length*3.9+6,mid=(y1+y2)/2;
    if(px-half<previous+3||px+half>w-4)continue;
    previous=px+half;
    buf+='<g pointer-events="none"><rect x="'+(px-half)+'" y="'+(mid-11)+'" width="'+(half*2)+'" height="22" rx="6" fill="'+(hot?"#fff1e5":flexible?"#f1edff":"#e4f6f1")+'" stroke="'+(hot?"#ffd5bf":flexible?"#d6cbf1":"#bce8de")+'"/>'+text(px,mid+4,label,hot?"alert bold":flexible?"choice bold":"bold")+"</g>";
  }
  const lastLabel=[-Infinity,-Infinity],lastTime=[-Infinity,-Infinity];
  function node(isA,id) {
    const point=(isA?L:R)[id],value=time(isA,id),y=isA?y1:y2;
    const px=(isA?A:B).pos.get(id),orig=x(value);
    const used=isA?(byA[id]?1:0):uses[id],hot=isA?(byA[id]&&uses[byA[id][1]]>1):used>1;
    const color=hot?"#d8612c":used?"#007d6b":"#8fa3aa";
    const label=(isA?"A":"B")+(id+1);
    const tip=label+" · 文件第 "+point.line+" 行\n原始值 "+point.ns+" ns\n"+(local?"本段":"")+"相对时间 "+exact(value)+" ms"+(used?(isA?"":" · 使用 "+used+" 次"):" · 未配对");
    let s=focus(isA?id:-1,isA?-1:id,tip);
    if(Math.abs(px-orig)>1)s+=line(orig,y+(isA?11:-11),px,y,"#698083",'stroke-dasharray="2 2"')+circle(orig,y+(isA?11:-11),2,"#698083");
    if(isA && id===located)s+=circle(px,y,15,"#c7ece6",'stroke="#006d5e" stroke-dasharray="3 3"');
    s+=circle(px,y,12,"transparent");
    if(hot)s+=circle(px,y,12,"#ffe5d6");
    s+=circle(px,y,7,"#fff",'stroke="'+color+'" stroke-width="2.2" class="pick"');
    if(used)s+=circle(px,y,3.7,color);
    const caption=label+(used>1?" ×"+used:""), track=Number(isA);
    const half=caption.length*4,center=clamp(px,half,w-half);
    if(center-half>=lastLabel[track]+2) {
      s+=text(center,y+(isA?-18:24),caption,hot?"bold alert":used?"bold":"");
      lastLabel[track]=center+half;
      const ts=fmt(value)+" ms", dist=ts.length*3.7, tx=clamp(px,dist,w-dist);
      if((isA?a:b).length<=(small?4:6)&&tx-dist>=lastTime[track]+4) {
        s+=text(tx,y+(isA?-34:39),ts);
        lastTime[track]=tx+dist;
      }
    }
    return s+"</g>";
  }
  a.forEach(i=>buf+=node(true,i));b.forEach(j=>buf+=node(false,j));
  if (!b.length) buf+=text((x0+x1)/2,y2+21,"本段无 B 帧");
  host.innerHTML=buf+"</svg>";
  drawCurve();
}
function drawCurve() {
  const host=$("spark"),w=host.clientWidth,h=host.clientHeight,arr=capacity().curve;
  if(!arr.length||!w||!h)return;
  const low=arr[0][0],high=arr[arr.length-1][0];
  const max=Math.max(1,...arr.map(v=>v[1]));
  const l=String(max).length*7+11,r=w-11;
  const x=t=>l+(t-low)/(high-low||1)*(r-l),y=n=>h-23-n/max*(h-36);
  const pts=arr.map(([t,n])=>x(t)+","+y(n));
  const txt=(a,b,t,anchor="end")=>'<text text-anchor="'+anchor+'" x="'+a+'" y="'+b+'">'+t+'</text>';
  let s='<svg viewBox="0 0 '+w+' '+h+'" aria-label="容差毫秒与可配对数量的采样曲线">';
  for(const v of [0,max])s+='<path d="M'+l+" "+y(v)+" H"+r+'" stroke="#e0e9e7"/>'+txt(l-6,y(v)+4,v);
  s+=txt(l,h-4,fmt(low),"start")+txt(r+6,h-4,fmt(high)+" ms");
  s+='<polygon fill="#e8f6f2" points="'+l+","+y(0)+" "+pts.join(" ")+" "+r+","+y(0)+'"/><polyline points="'+pts.join(" ")+'" fill="none" stroke="#008474" stroke-width="2"/>';
  arr.forEach(([t,n])=>{
    const active=t===report.tolerance;
    s+='<g class="focusable" data-time="'+msStr(t)+'" data-count="'+n+'" tabindex="0" role="button" aria-label="容差 '+msStr(t)+' 毫秒，可配 '+n+' 对"><circle cx="'+x(t)+'" cy="'+y(n)+'" r="7" fill="transparent"/><circle class="pick" cx="'+x(t)+'" cy="'+y(n)+'" r="'+(active?5:2.3)+'" fill="'+(active?"#027566":"white")+'" stroke="#027566" stroke-width="1.6"/></g>';
  });
  host.innerHTML=s+"</svg>";
  readCurve();
}
function readCurve(el){$("curve-readout").textContent=(el&&+el.dataset.time!==report.tolerance?"预览 ":"")+(el?el.dataset.time:msStr(report.tolerance))+" ms · "+(el?el.dataset.count:pairCount())+" 对"}
function showRows(refresh=false) {
  if(refresh){
    rows=[];
    if(filter==="right")uses.forEach((x,j)=>{if(!x)rows.push([-1,j,null])});
    else if(filter==="changeable")rows=data.pairs.filter(([i])=>optionsByA[i]>1);
    else report.left.forEach((_,i)=>{const p=byA[i];if(!p)rows.push([i,-1,null]);else if(filter==="all"||uses[p[1]]>1)rows.push(p)});
    for(const btn of $("filters").children)btn.setAttribute("aria-pressed",String(btn.dataset.filter===filter));
  }
  const max=Math.max(1,Math.ceil(rows.length/tableSize));rowPage=clamp(rowPage,0,max-1);
  pager("table-pages",max,rowPage);
  $("row-note").textContent=methods[policy]+(isComparing()?(choice?"方案二":"方案一"):"")+" · 共 "+rows.length+" 条 · 行号含表头与注释";
  $("rows").innerHTML=rows.slice(rowPage*tableSize,(rowPage+1)*tableSize).map(([i,j,v])=>{
    const a=report.left[i],b=report.right[j],unpaired=!a||!b,reused=uses[j]>1;
    const reason=policy==="optimal" && a && !b && report.unmatched
      ? (outside.has(i)?"窗口内无候选":"候选被占用") : "未配对";
    const flexible=!unpaired&&optionsByA[i]>1;
    const status=unpaired?reason:reused?"复用 ×"+uses[j]:flexible?"可替换":policy==="optimal"?"必选":"已配对";
    const start=i>=0 && i===located?'<tr class="located" aria-current="true">':'<tr>';
    return start+[a?.line??"—",a?.ns??"—",b?.line??"—",b?.ns??"—",v==null?"—":exact(v)].map(t=>"<td>"+t+"</td>").join("")+'<td><span class="tag '+(unpaired?"idle":reused?"warn":flexible?"choice":"")+'">'+status+"</span></td></tr>";
  }).join("")||'<tr><td colspan="6">当前策略没有此类记录。</td></tr>';
}
function download(filename,content,type) {
  const link=document.createElement("a");
  const url=URL.createObjectURL(new Blob([content],{type}));
  link.href=url;link.download=filename;document.body.append(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),3000);
}
function exportCsv() {
  const name=choice?"optimal_alternative":policy;
  const lines=["policy,a_line,a_ns,b_line,b_ns,delta_ms,b_uses,status,tolerance_ms,b_offset_ms"];
  const append=(i,j,v)=>{
    const a=report.left[i],b=report.right[j];
    lines.push([name,a?.line,a?.ns,b?.line,b?.ns,v==null?"":exact(v),uses[j],
      !a?"unused_b":!b?"unmatched_a":uses[j]>1?"reuse":"matched",msStr(report.tolerance),msStr(report.offset)].join(","));
  };
  report.left.forEach((_,i)=>{if(byA[i])append(...byA[i]);else append(i,-1,null)});
  uses.forEach((n,j)=>{if(!n)append(-1,j,null)});
  download("pairscope-"+name+".csv","\ufeff"+lines.join("\r\n")+"\r\n","text/csv;charset=utf-8");
}
function popup(visible) {
  $("exports").hidden=!visible;
  $("export").setAttribute("aria-expanded",String(visible));
}
$("export").onclick=()=>popup($("exports").hidden);
$("json").onclick=()=>{popup(false);if(!$("export").disabled)download(isSummary()?"pairscope-summary.json":isExact()?"pairscope-exact.json":"pairscope.json",JSON.stringify(report,null,2),"application/json")};
$("csv").onclick=()=>{popup(false);if(!$("export").disabled&&!isSummary())exportCsv()};
document.addEventListener("click",e=>{if(!e.target.closest(".pop"))popup(false)});
document.addEventListener("keydown",e=>{if(e.key==="Escape"){popup(false);$("hint").hidden=true}});
$("help").onclick=()=>$("manual").showModal();
document.querySelectorAll(".close").forEach(btn=>btn.onclick=()=>btn.closest("dialog").close());
const latestRead={left:0,right:0}, loading=new Set(), previews=new Map();
function pending(key,reading) {
  if(reading)loading.add(key);else loading.delete(key);
  $(key).readOnly=reading || previews.has(key);
  $("apply").disabled=loading.size>0;
}
// Avoid laying out tens of thousands of editable lines in the dialog. Keep
// the full text separate from the read-only preview, including column data.
function setDraft(key,text,name="") {
  const field=$(key),label=$(key+"-name");
  const preview=text.length>16384 || text.split("\n",1001).length>1000;
  if(preview)previews.set(key,text);else previews.delete(key);
  field.readOnly=preview;
  field.value=preview?text.slice(0,1000).split("\n",8).join("\n"):text;
  label.textContent=name;
  if(preview){
    label.append(" 仅预览开头，计算使用全文。");
    const clear=document.createElement("button");
    clear.className="quiet";clear.textContent="清空重填";
    clear.onclick=()=>{setDraft(key,"");field.focus()};
    label.append(clear);
  }
}
$("import").onclick=()=>{
  issue("import-error","");
  const input=source||samples.reuse;
  for(const key of ["left","right"]){
    latestRead[key]++;setDraft(key,input[key]);pending(key,false);
  }
  $("unit").value=input.unit;
  $("start-tol").value=report?msStr(report.tolerance):input.tol;
  $("importer").showModal();
};
document.querySelectorAll("[data-file]").forEach(btn=>{
  const key=btn.dataset.file,field=$(key+"-file");
  btn.onclick=()=>{field.value="";field.click()};
  $(key).oninput=()=>{latestRead[key]++;$(key+"-name").textContent=""};
  $(key).onpaste=e=>{
    if(loading.has(key)||!e.clipboardData)return;
    const text=e.clipboardData.getData("text/plain");
    if(!text)return;
    const input=$(key);
    if(!previews.has(key) && text.length<2000)return;
    e.preventDefault();
    const next=previews.has(key)?text:
      input.value.slice(0,input.selectionStart)+text+input.value.slice(input.selectionEnd);
    setDraft(key,next.replace(/\r\n?/g,"\n"));
  };
  field.onchange=async()=>{
    const f=field.files[0]; if(!f)return;
    const seq=++latestRead[key];
    setDraft(key,"");pending(key,true);$(key+"-name").textContent="读取中…";
    try {
      if(f.size>16*1024*1024)throw Error("文件超过 16 MB，请先只保留时间戳列。");
      const s=new TextDecoder("utf-8",{fatal:true}).decode(await f.arrayBuffer());
      if(seq!==latestRead[key])return;
      if(s.includes("\0"))throw Error("请使用 UTF-8 文本文件。");
      setDraft(key,s.replace(/\r\n?/g,"\n"),f.name);
      issue("import-error","");
    }catch(e){
      if(seq===latestRead[key]){$(key+"-name").textContent="";issue("import-error","读取失败。"+e.message)}
    }finally{if(seq===latestRead[key])pending(key,false)}
  };
});
$("apply").onclick=async()=>{
  const draft=key=>previews.get(key)??$(key).value;
  const input={left:draft("left"),right:draft("right"),unit:$("unit").value,tol:$("start-tol").value};
  const dialog=$("importer"),body=dialog.querySelector(".dialog-body");
  body.inert=true;$("apply").disabled=true;$("apply").textContent="正在分析…";
  issue("import-error","");
  try {
    if(await load("input",input))dialog.close();
  } finally {
    body.inert=false;$("apply").disabled=false;$("apply").textContent="分析配对";
  }
};
$("importer").addEventListener("close",()=>{
  if($("importer").querySelector(".dialog-body").inert){
    stopAnalysis();
    if(report && !$("error").textContent)ready(report);
  }
});
$("example").onchange=e=>load(e.target.value);
$("exact").onclick=async()=>{
  const base=report;
  issue("exact-note","");
  try {
    const res=await analyze(source,msStr(base.tolerance),msStr(base.offset),true);
    if(!res)return;
    policy="optimal";filter="all";page=rowPage=0;
    ready(res);
  } catch(e) {
    // This optional computation can still exceed the edge budget. The
    // summary has the same parameters and remains valid for inspection.
    ready(base);issue("exact-note",e.message+" 已保留摘要，可导出 JSON。");
  }
};
$("back").onclick=()=>{if(isExact())ready(exactBase)};
$("options").onclick=e=>{
  const btn=e.target.closest("[data-choice]");
  if(btn)compareAt(diffPage,Number(btn.dataset.choice));
};
$("differences").onclick=e=>{
  const btn=e.target.closest("button");
  if(btn)compareAt(diffPage+(btn.classList.contains("next")?1:-1),choice);
};
$("strategies").onclick=e=>{const btn=e.target.closest("[data-policy]");if(btn)switchPolicy(btn.dataset.policy)};
$("finding").onclick=e=>{const btn=e.target.closest("[data-show]");if(btn)switchPolicy(btn.dataset.show)};
function clearLocation() {
  located=-1;$("line").value="";issue("line-note","");
}
$("locate").onsubmit=e=>{
  e.preventDefault();
  if(isSummary())return;
  const line=$("line").valueAsNumber;
  const list=report.left;
  let lo=0,hi=list.length;
  while(lo<hi){
    const mid=(lo+hi)>>1;
    if(list[mid].line<line)lo=mid+1;else hi=mid;
  }
  const found=list[lo]?.line===line;
  $("line-note").classList.toggle("invalid",!found);
  located=found?lo:-1;
  if(found){
    filter="all";rowPage=Math.floor(lo/tableSize);page=Math.floor(lo/pageSize);
    issue("line-note","已定位到 A"+(lo+1)+"，时间线与明细均已标记。");
  }else issue("line-note","第 "+line+" 行没有时间戳。请跳过表头、注释和空行，末条记录在第 "+list.at(-1).line+" 行。");
  showRows(true);draw();
};
$("filters").onclick=e=>{const btn=e.target.closest("[data-filter]");if(btn){clearLocation();filter=btn.dataset.filter;rowPage=0;showRows(true);draw()}};
$("pages").onclick=e=>{const btn=e.target.closest("button");if(btn){clearLocation();page+=btn.classList.contains("next")?1:-1;draw();showRows()}};
$("table-pages").onclick=e=>{const btn=e.target.closest("button");if(btn){clearLocation();rowPage+=btn.classList.contains("next")?1:-1;showRows();draw()}};
$("range").oninput=e=>{
  const x=e.target, value=+x.value;
  const resolution=Math.max(.000001,10**(Math.floor(Math.log10(+x.max))-2));
  $("tol").value=msStr(Math.min(+x.max,Math.round(value/resolution)*resolution));
  x.style.setProperty("--percent",100*value/x.max+"%");schedule();
};
$("tol").oninput=$("offset").oninput=schedule;
// A change on blur can arrive after the debounced render. Replacing the
// element under the pointer then would swallow a click on the chart or button.
$("range").onchange=$("tol").onchange=$("offset").onchange=()=>{if(timer)recompute()};
function adjust(dir){$("offset").value=msStr(clamp((+$("offset").value||0)+dir*nudge,-bound,bound));recompute()}
$("less").onclick=()=>adjust(-1);$("more").onclick=()=>adjust(1);
$("reset").onclick=()=>{$("offset").value="0";$("tol").value=source.tol;rangeBase=Number(source.tol);recompute()};
$("tight").onclick=$("restore").onclick=()=>{
  $("tol").value=msStr(capacity().tight_ms);
  recompute(true);
};
function activatePoint(e) {
  const el=e.target.closest("[data-time]");
  if(!el)return;
  $("tol").value=el.dataset.time;
  recompute();
  if(e.type==="keydown")$("tol").focus();
}
$("spark").onclick=activatePoint;
$("spark").onkeydown=e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();activatePoint(e)}};
for(const name of ["pointermove","focusin"])$("spark").addEventListener(name,e=>readCurve(e.target.closest("[data-time]")));
for(const name of ["pointerleave","focusout"])$("spark").addEventListener(name,()=>readCurve());
function unhighlight(){
  $("hint").hidden=true;
  $("diagram").querySelectorAll(".fade").forEach(el=>el.classList.remove("fade"));
}
function highlight(event) {
  const el=event.target.closest("[data-info]");
  if(!el){unhighlight();return}
  const a=+el.dataset.a,b=+el.dataset.b;
  const info=$("hint");info.textContent=el.dataset.info;info.hidden=false;
  const outer=$("diagram").getBoundingClientRect(),rect=el.getBoundingClientRect();
  const cx=(event.clientX||rect.left+rect.width/2)-outer.left,cy=(event.clientY||rect.top+rect.height/2)-outer.top;
  info.style.left=clamp(cx-info.offsetWidth/2,0,outer.width-info.offsetWidth)+"px";
  info.style.top=(cy>info.offsetHeight+14?cy-info.offsetHeight-12:cy+16)+"px";
  const targetB=b>=0?b:byA[a]?.[1];
  $("diagram").querySelectorAll("[data-info]").forEach(node=>{
    const nodeA=+node.dataset.a,nodeB=+node.dataset.b;
    const related=(a>=0&&nodeA===a)||(targetB!=null&&(nodeB===targetB||byA[nodeA]?.[1]===targetB));
    node.classList.toggle("fade",!related);
  });
}
$("diagram").onpointermove=$("diagram").onpointerdown=highlight;
$("diagram").addEventListener("focusin",highlight);
$("diagram").onpointerleave=unhighlight;
$("diagram").addEventListener("focusout",unhighlight);
document.addEventListener("pointerdown",e=>{if(!e.target.closest("#diagram"))unhighlight()});
if(window.ResizeObserver){
  const observer=new ResizeObserver(()=>draw());
  observer.observe($("diagram"));observer.observe($("spark"));
}
else window.addEventListener("resize",draw);
if(location.protocol==="https:" || location.protocol==="http:"){
  $("events-link").hidden=false;
  $("review-link").hidden=false;
  $("events-link").href=location.pathname.endsWith("/web/index.html")?"events.html#zh":"index.html#zh";
}
load("reuse");
})();

