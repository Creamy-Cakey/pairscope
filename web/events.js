(() => {
'use strict'
const $=id=>document.getElementById(id)
let zh=location.hash==='#zh'||(!location.hash&&navigator.language.startsWith('zh'))
const tr=(en,cn)=>zh?cn:en
const examples={
  swing:['4000\n6400\n13000','5400\n7600\n11900\n14100','ms','1500',['1000','1200','1400','1500']],
  quake:['0','899\n1709','ms','2000',['500','899','2000']],
  ticks:['10\n50\n90','10\n51\n90','tick','1',['0','1','5']],
  own:['','','ms','50',[]]
}
let active='swing',report=null,page=0,worker=null,pending=false,serial=0
let reads={ref:0,det:0}
if(location.protocol==='file:'||location.pathname.endsWith('/web/events.html'))$('kit').hidden=true
if(location.pathname.endsWith('/web/events.html'))$('old').href='index.html'
const text=(id,value)=>$(id).textContent=value
const unit=()=>$('unit').value==='tick'?'tick':'ms'
const demo=()=>active!=='own'
const custom=()=>{
  if(demo()){active='own';labels()}
  invalidate()
}
function labels(){
  document.documentElement.lang=zh?'zh-CN':'en'
  document.querySelectorAll('[data-en]').forEach(e=>e.textContent=zh?e.dataset.zh:e.dataset.en)
  text('lang',zh?'English':'中文')
  $('review').href='review.html'+(zh?'':'#en')
  text('first',active==='ticks'?tr('A · Rater 1','A · 标注员 1'):tr('A · Reference','A · 参考标注'))
  text('second',active==='ticks'?tr('B · Rater 2','B · 标注员 2'):tr('B · Detections','B · 检测结果'))
  document.querySelectorAll('[data-demo]').forEach(e=>e.setAttribute('aria-pressed',e.dataset.demo===active))
  const info={
    swing:[tr('Synthetic · One observed span, same event class.','合成示例 · 同一场次、同一类别、连续观测。'),
      tr('Try ±1,400 ms, then ±1,200 ms','试着把容差从 1,400 调到 1,200 ms'),
      tr('At 1,400 ms a closest-first policy gives the 5,400 detection to 6,400, stranding the 4,000 reference. Matching 4,000 → 5,400 and 6,400 → 7,600 saves both. The last reference has two equally close detections. The times are synthetic. No watch was tested.','容差为 1,400 ms 时，先选最近的一对会把 5,400 分给 6,400，导致 4,000 漏配。改为 4,000 → 5,400 和 6,400 → 7,600，两次都能保留。最后一次挥杆有两条同样近的记录。这是合成回归样例，不能当成设备实测。')],
    quake:[tr('Public sample · One P-wave annotation, two detections.','公开样本 · 一条 P 波到时标注，两次检测。'),
      tr('A second detection cannot earn a second hit','同一次到时不能重复得分'),
      tr('Both detections fall inside a deliberately wide 2 s window. Only one can use the reference. Tighten to 500 ms and neither qualifies. Split by station, channel, phase and recording before scoring.','刻意放宽到 2 秒后，两次检测都落在窗口内，但只有一次能计入命中。收紧至 500 毫秒后，两次都超限。实测请按台站、通道、震相与记录分组。')],
    ticks:[tr('Synthetic · Sample positions, in whole ticks.','合成示例 · 整数采样点序号。'),
      tr('Agreement changes with the accepted boundary','允许错开一个采样点，结果会改变'),
      tr('Two reviewers marked three boundaries. Exact agreement gives F1 = 2/3. Allowing one sample gives F1 = 1. Neither reviewer is privileged. Swapping A and B swaps precision and recall.','两人都标了三处变点。完全相同时才计入，F1 为 2/3。允许相差一个采样点，F1 为 1。两者地位相同，互换 A、B 时精确率与召回率交换。')],
    own:[tr('Keep each class and recording separate.','请按类别、场次与有效观测段分别评估。'),
      tr('Before importing your own data','使用自己的数据前'),
      tr('Align clocks first. Exclude unobserved intervals and score each remaining segment separately. Use the offline kit to compare multiple sessions. A blank stream represents an observed interval with zero events, never missing data.','先校时并去掉不可观测区间。每段有效观测单独计算。多场次比较请使用离线工具包。只有确实观测到零事件时才使用空列表，缺失数据不能当成零事件。')]
  }[active]
  ;['notice','tip','example'].forEach((id,i)=>text(id,info[i]))
  $('credit').hidden=active!=='quake'
  text('tolName',tr('± Window','± 容差')+' ('+unit()+')')
  text('offName',tr('B shift','B 偏移')+' ('+unit()+')')
  $('presets').replaceChildren()
  for(const preset of examples[active][4]){
    const btn=document.createElement('button')
    btn.textContent='±'+preset
    btn.setAttribute('aria-pressed',preset===$('tol').value)
    btn.onclick=()=>{$('tol').value=preset;run()}
    $('presets').append(btn)
  }
}
function invalidate(){
  serial++
  worker?.terminate();worker=null;report=null;pending=false
  $('results').hidden=true;$('json').disabled=true
  text('message',tr('Run to update the results.','请重新评估以更新结果。'))
}
function load(name){
  reads.ref++;reads.det++
  active=name
  const [a,b,u,t]=examples[name]
  $('ref').value=a;$('det').value=b;$('unit').value=u;$('tol').value=t;$('off').value='0'
  if(name==='own'){labels();invalidate();$('ref').focus()}else run()
}
function run(){
  invalidate()
  labels()
  const request=serial
  const args=['ref','det','unit','tol','off'].map(id=>$(id).value)
  function receive(payload){
    if(serial!==request)return
    worker?.terminate();worker=null;pending=false
    const r=JSON.parse(payload)
    if(r.error){
      let message=r.error
      if(!zh){
        const line=r.error.match(/第 (\d+) 行/)
        message=r.error.includes('500000')?'Over 500,000 candidates after pruning. Reduce the tolerance or split recordings.':
          line?'Check nonnegative, sorted timestamps and precision at '+(r.error.includes('参考')?'A':'B')+' line '+line[1]+'.':
          'Check units, numeric limits, window and shift. Maximum 50,000 rows per stream.'
      }
      text('message',message);return
    }
    report=r;page=0;text('message','');draw()
  }
  if(args.slice(0,2).some(s=>new Blob([s]).size>16777216)){text('message',tr('List exceeds 16 MiB.','列表超过 16 MiB。'));return}
  if(window.Worker && args[0].length+args[1].length>3000){
    const url=URL.createObjectURL(new Blob(['('+window.pairScopeInstall.toString()+')();self.onmessage=e=>self.postMessage(pairScopeScoreEvents(...e.data));'],{type:'text/javascript'}))
    try{worker=new Worker(url)}catch{}finally{URL.revokeObjectURL(url)}
    if(worker){
      pending=true;text('message',tr('Scoring…','计算中…'))
      worker.onmessage=e=>receive(e.data)
      worker.onerror=()=>{if(request===serial){invalidate();text('message',tr('Worker failed. Split the input and retry.','计算失败，请分段重试。'))}}
      worker.postMessage(args);return
    }
  }
  receive(window.pairScopeScoreEvents(...args))
}
function display(value){
  if(value===null)return '—'
  const n=Number(value)
  return (n>0?'+':'')+(report.distance_unit==='ns'?String(n/1e6):String(n))
}
function draw(){
  const r=report
  $('results').hidden=false;$('json').disabled=false
  $('totals').innerHTML=[[tr('Hits','命中'),r.tp],[tr('Extra','多报'),r.fp],[tr('Missed','漏报'),r.fn]]
    .map(([s,n],i)=>'<span class="'+(i&&n?'warn':'')+'">'+s+' '+n+'</span>').join('')
  $('scores').innerHTML=[[tr('Precision','精确率'),r.precision],[tr('Recall','召回率'),r.recall],['F1',r.f1]]
    .map(([s,n])=>'<div>'+s+'<strong>'+(n===null?'—':(100*n).toFixed(1)+'%')+'</strong><i><b style="width:'+(n*100)+'%"></b></i></div>').join('')
  const k=r.tp-r.forced_count
  $('note').classList.toggle('tie',!!k)
  text('note',!r.tp?tr('No pairs. A dash means the denominator is zero.','没有配对，分母为零的指标显示为横线。'):
    !k?tr('All matched pairs are fixed under the current objective.','在当前优化目标下，所有命中对都必选。'):
    tr(k+' of '+r.tp+' matched positions can change at the same total cost. Purple rows need review.',r.tp+' 个命中位置中，'+k+' 个有同样好的其他选法。紫色行建议复核。'))
  text('unitLabel',tr('Signed delay · ','带符号偏差 · ')+unit())
  const start=page*6
  $('plot').innerHTML=r.pairs.slice(start,start+6).map(([a,b,d,c])=>{
    const x=50+50*Number(d)/(Number(r.tolerance)||1)
    return '<div class="entry '+(c>1?'tie':'')+'"><span>A'+a+' → B'+b+'</span><b class="track"><i style="left:'+x+'%"></i></b><span>'+display(d)+'</span></div>'
  }).join('')
  const lines=a=>a.slice(0,6).join(', ')+(a.length>6?' …':'')
  const parts=[]
  if(r.tp)parts.push(tr('Signed P50 ','偏差 P50 ')+display(r.p50_signed)+' · '+tr('Absolute P95 ','绝对偏差 P95 ')+display(r.p95_absolute).replace(/^\+/,'')+' '+unit())
  if(r.missed.length)parts.push(tr('Missed A rows ','漏报 A 行 ')+lines(r.missed))
  if(r.contested.length)parts.push(tr('Contested B rows ','窗口内未配对的 B 行 ')+lines(r.contested))
  if(r.outside.length)parts.push(tr('Outside window B rows ','超窗 B 行 ')+lines(r.outside))
  $('extra').innerHTML=parts.join('<br>')
  $('pages').hidden=r.tp<=6;$('prev').disabled=page===0;$('next').disabled=start+6>=r.tp
  text('page',(page+1)+' / '+Math.ceil(r.tp/6))
}
$('prev').onclick=()=>{page--;draw()}
$('next').onclick=()=>{page++;draw()}
$('run').onclick=run
$('lang').onclick=()=>{zh=!zh;labels();if(report)draw();else if(!pending)invalidate()}
document.querySelectorAll('[data-demo]').forEach(btn=>btn.onclick=()=>load(btn.dataset.demo))
for(const id of ['ref','det']){
  $(id).oninput=()=>{reads[id]++;custom()}
  $(id+'Open').onclick=()=>$(id+'File').click()
  $(id+'File').onchange=async e=>{
    const file=e.target.files[0]
    if(!file)return
    const n=++reads[id];e.target.value='';custom()
    try{
      if(file.size>16777216)throw Error()
      const data=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())
      if(reads[id]!==n)return
      $(id).value=data;invalidate()
    }catch{
      if(reads[id]===n){invalidate();text('message',tr('Use a valid UTF-8 file up to 16 MiB. Previous input retained.','请用不超过 16 MiB 的 UTF-8 文件，已保留先前输入。'))}
    }
  }
}
$('unit').onchange=()=>{custom();labels()}
$('off').oninput=custom
$('tol').oninput=()=>{invalidate();labels()}
$('json').onclick=()=>{
  if(!report)return
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}))
  a.download='pairscope-events.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000)
}
load(['swing','ticks','quake'].includes(location.hash.slice(1))?location.hash.slice(1):'swing')
})()
