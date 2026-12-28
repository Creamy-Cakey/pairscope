(() => {
'use strict'
const $=id=>document.getElementById(id)
const zhDefault=location.hash!=='#en'
let zh=zhDefault, result=null, index=0, page=0, task=null, job=0
const reads={a:0,b:0}
const t=(cn,en)=>zh?cn:en
const text=(id,s)=>$(id).textContent=s
const data={
  train:['0 14 24 34 44 60 75.997 90 110','0.6 9 19 29 39 49.1 60.1 71 81 89.5 116','6','0.05',1,['0','0.01','0.05']],
  micro:['4.997','0 10','6','0.003',0,['0','0.002999','0.003']],
  gap:['0 31.04156','19.836064 29.18819','20','0.5',0,['0','0.1','0.5']],
  shift:['0 33 66 99 132 165 198','33 66 99 132 165 198 231','10','0.5',0,['0','0.5']],
  own:['','','6','0.05',0,[]]
}
if(location.pathname.endsWith('/web/review.html')){$('events').href='events.html';$('frames').href='index.html'}
const mobile=()=>innerWidth<=560
const state=i=>result.certified[i]?'fixed':result.decided[i]?'variable':'unknown'
const label=s=>({fixed:t('稳定','Stable'),variable:t('可变','Variable'),unknown:t('待定','Unknown')})[s]
const ns=n=>{
  if(n===null)return t('不可替换','None')
  const s=String(n), sign=s.startsWith('-')?'−':''
  const a=s.replace(/^-/,'').padStart(7,'0'),fraction=a.slice(-6).replace(/0+$/,'')
  return sign+a.slice(0,-6)+(fraction?'.'+fraction:'')
}
const same=(a,b)=>a[0]===b[0]&&a[1]===b[1]
const pair=p=>'A'+p[0]+' → B'+p[1]
const sample=()=>$('sample').value
const filter=()=>$('filter').value
const lines=()=>result.rows.map((_,i)=>i).filter(i=>filter()==='all'||filter()===state(i))
function labels(){
  document.documentElement.lang=zh?'zh-CN':'en'
  document.title=t('PairScope · 配对复核','PairScope · Review matches')
  for(const x of document.querySelectorAll('[data-t]')) x.textContent=x.dataset.t.split('|')[zh?0:1]
  text('lang',t('English','中文'))
  text('tip',{
    train:t('合成触发记录。点选 A2，比较两条路径。再将误差从 0.05 调到 0.01 ms。','Synthetic triggers. Select A2 and compare paths. Change uncertainty from 0.05 to 0.01 ms.'),
    micro:t('相对时间示例。相邻两个选项只差 6 微秒，试试最后两个误差档。','Two options differ by 6 µs. Compare the last two presets.'),
    gap:t('合成边界案例。A1 可能掉出窗口，观察 A2 是否也需要复核。','Synthetic example. A1 can fall outside the window. Does A2 also change?'),
    shift:t('合成反例。B 的时钟晚 33 ms。偏移为 0 时，六对全都稳定，也全配错。试试 B −33 ms。','Synthetic counterexample. B runs 33 ms late. At zero shift all six pairs are stable and wrong. Try B −33 ms.'),
    own:t('先用独立信号校时。若 A 和 B 各有 ±0.1 ms 误差，相对误差上限可填 0.2 ms。','Calibrate clocks first. If each side can move by 0.1 ms, allow 0.2 ms of relative error.')
  }[sample()])
  $('shortcuts').replaceChildren()
  const shift=sample()==='shift'
  for(const n of shift?['0','-33']:data[sample()][5]){
    const btn=document.createElement('button'), control=$(shift?'off':'jitter')
    btn.textContent=(shift?'B ':'±')+n+' ms'
    btn.setAttribute('aria-pressed',control.value===n)
    btn.onclick=()=>{control.value=n;run(index)}
    $('shortcuts').append(btn)
  }
  const hints=[
    [t('替换代价 · 毫秒','Margin · milliseconds'),t('禁止指定配对，仍配齐同样多对时，总绝对偏差至少增加多少。零代表同样好的另一种配法。不可替换表示要少配至少一对。','Minimum increase in total absolute delay after banning this pair at fixed count. Zero means a tie. None means the count must drop.')],
    [t('稳定、可变与待定','Three outcomes'),t('在行序不变时，每个时差可独立变化 ±J。稳定表示所有最优解都包含该对。可变表示有反例。待定表示尚不能证明，导出时只保留稳定行。','Each delay may vary independently by ±J at fixed row order. A stable pair survives all optima. Variable has a counterexample. Unknown is inconclusive. Only stable pairs enter the CSV.')],
    [t('先确认时钟与事件身份','Check clock alignment'),t('稳定只在给定模型下成立。设备时钟偏移一整帧时，算法可能稳定地配错。必须另用同步信号或事件标签检查。图中间距表示顺序，行号沿用源文件。','A clock off by one frame can make a wrong match stable. Verify with sync signals or labels. The diagram shows order, with line numbers from each file.')]
  ]
  $('guide').innerHTML=hints.map(([k,v])=>'<div><b>'+k+'</b>'+v+'</div>').join('')
}
function clear(){
  job++;task?.terminate();task=null;result=null
  $('report').hidden=true;$('save').disabled=$('export').disabled=true
  text('message',t('输入已改变，请重新计算。','Inputs changed. Recompute to update.'))
}
function load(){
  reads.a++;reads.b++
  const [a,b,windowMs,j,r]=data[sample()]
  $('a').value=a.replaceAll(' ','\n');$('b').value=b.replaceAll(' ','\n')
  $('unit').value='ms';$('tol').value=windowMs;$('off').value='0';$('jitter').value=j
  $('filter').value='all';$('import').hidden=sample()!=='own'
  index=r
  if(sample()==='own'){labels();clear();$('a').focus()}else run(r)
}
function run(pick,byFilter=false){
  clear();labels()
  const id=job
  const args=['a','b','unit','tol','off','jitter'].map(k=>$(k).value)
  if(args.slice(0,2).some(x=>new Blob([x]).size>16777216)){
    text('message',t('每侧输入最多 16 MiB。','Each list can contain up to 16 MiB.'));return
  }
  const calculate=function(input){
    const {args,pick,filter}=input
    let r=JSON.parse(globalThis.pairScopeMargins(...args,pick<0?'':String(pick+1)))
    if(r.error&&pick>=0)r=JSON.parse(globalThis.pairScopeMargins(...args,''))
    if(r.error||!r.rows.length)return r
    const match=i=>filter==='all'||filter===(r.certified[i]?'fixed':r.decided[i]?'variable':'unknown')
    if(!r.rank||!match(r.rank-1)){
      const first=r.rows.findIndex((_,i)=>match(i))
      if(first>=0)r=JSON.parse(globalThis.pairScopeMargins(...args,String(first+1)))
    }
    return r
  }
  const input={args,pick,filter:filter()}
  const receive=r=>{
    if(id!==job)return
    task?.terminate();task=null
    if(r.error){text('message',zh?r.error:'Check chronological order, units and limits. Split files above 50,000 rows or 500,000 edges after pruning.');return}
    result=r;index=r.rank?r.rank-1:0
    page=Math.max(0,Math.floor(lines().indexOf(index)/9))
    if(!byFilter&&!r.rows.length)$('filter').value='all'
    text('message','');draw()
  }
  if(args[0].length+args[1].length>2600&&window.Worker){
    const url=URL.createObjectURL(new Blob(['('+window.pairScopeInstall.toString()+')();self.onmessage=e=>self.postMessage(('+calculate.toString()+')(e.data))'],{type:'text/javascript'}))
    try{task=new Worker(url)}catch{}finally{URL.revokeObjectURL(url)}
    if(task){
      text('message',t('正在复核…','Reviewing…'))
      task.onmessage=e=>receive(e.data)
      task.onerror=()=>{if(job===id){clear();text('message',t('计算失败，请分段检查。','Calculation failed. Try smaller recordings.'))}}
      task.postMessage(input);return
    }
  }
  receive(calculate(input))
}
function diagram(){
  const {rows,witness:w}=result
  const total=rows.length, limit=mobile()?4:9
  const lo=Math.max(0,Math.min(index-Math.floor((limit-1)/2),total-limit))
  const path=rows.slice(lo,lo+limit), alt=w?w.slice(lo,lo+limit):[]
  const width=Math.max(260,Math.round($('diagram').getBoundingClientRect().width)-(mobile()?12:32))
  const group=[0,1].map(i=>[...new Set([...path,...alt].map(p=>p[i]))].sort((a,b)=>a-b))
  const x=(k,value)=>group[k].length===1?width/2:44+(width-74)*group[k].indexOf(value)/(group[k].length-1)
  const edge=(p,color,dashed,bold)=>{
    const a=x(0,p[0]),b=x(1,p[1])
    return '<path d="M'+a+' 42 C'+a+' 86 '+b+' 86 '+b+' 130" fill="none" stroke="'+color+'" stroke-width="'+(bold?3.6:2.1)+'" '+(dashed?'stroke-dasharray="6 4"':'')+'/>'
  }
  let svg='<svg role="img" aria-label="'+pair(rows[index])+'" viewBox="0 0 '+width+' 170" font-family="system-ui" font-size="12.5">'
  for(let k=0;k<2;k++){
    const y=k?130:42
    svg+='<text x="6" y="'+(y+4)+'" font-weight="700" fill="#b9d3db">'+(k?'B':'A')+'</text><path d="M27 '+y+'H'+(width-13)+'" stroke="#3b5361"/>'
  }
  path.forEach((p,i)=>{svg+=edge(p,lo+i===index?'#ffb47f':alt[i]&&!same(p,alt[i])?'#61e6c5':'#7396a2',false,lo+i===index)})
  alt.forEach((p,i)=>{if(!same(p,path[i]))svg+=edge(p,'#cdacff',true,lo+i===index)})
  for(let k=0;k<2;k++){
    const y=k?130:42
    for(const n of group[k]){
      const chosen=n===rows[index][k],changed=w&&w[index][k]!==rows[index][k]&&n===w[index][k]
      const color=chosen?'#ffb47f':changed?'#d5baff':'#c9dfe2'
      svg+='<circle cx="'+x(k,n)+'" cy="'+y+'" r="'+(chosen?6:4)+'" stroke="'+color+'" stroke-width="2.4" fill="#112c39"/><text text-anchor="middle" x="'+x(k,n)+'" y="'+(k?157:22)+'" fill="'+color+'" font-weight="'+(chosen?760:520)+'">'+n+'</text>'
    }
  }
  $('diagram').innerHTML=svg+'</svg><div class="legend"><span><b style="background:#ffb47f"></b>'+t('选中配对','Selected')+'</span><span><b></b>'+t('受影响的原配对','Displaced')+'</span>'+(w?'<span><b class="alt"></b>'+t('禁用后的改配','Replacement')+'</span>':'')+'<span>'+t('按源行排列','Source order')+'</span></div>'
}
function draw(){
  const r=result, row=r.rows[index],w=r.witness
  $('report').hidden=false;$('save').disabled=false
  const n=r.rows.length,yes=r.certified.filter(Boolean).length,u=n-r.decided.filter(Boolean).length
  $('export').disabled=!yes
  $('stats').innerHTML=[[t('配对数','Matched'),n],[t('稳定 · 可导出','Stable · ready'),yes],[t('可变 · 有反例','Variable · proven'),n-yes-u],[t('待定 · 需复核','Unresolved'),u]].map(([s,v])=>'<div>'+s+'<b>'+v+'</b></div>').join('')
  const all=lines()
  const show=all.includes(index)
  text('target',show?pair(row):t('没有符合条件的配对','No matching rows'))
  for(const id of ['diagram','flag','costs','verdict','explanation'])$(id).hidden=!show
  if(show){
    const s=state(index),cost=row[3]
    text('flag',label(s));$('flag').className=s
    diagram()
    $('costs').innerHTML=[[t('原总偏差','Original'),ns(r.total_ns)],[t('禁用后总偏差','If excluded'),!w?'—':ns(BigInt(r.total_ns)+BigInt(cost))],[t('替换代价','Margin'),ns(cost)]].map(([k,v])=>'<div>'+k+'<b>'+v+(v==='—'||!/[0-9]/.test(v)?'':' ms')+'</b></div>').join('')
    const moved=w?w.reduce((n,p,i)=>n+(!same(p,r.rows[i])?1:0),0):0
    text('verdict',w?t('禁用 '+pair(row)+' 后仍有 '+n+' 对。替代方案改变了 '+moved+' 个位置，第 '+(index+1)+' 对变为 '+pair(w[index])+'。','Removing '+pair(row)+' keeps '+n+' pairs. The alternative changes '+moved+' ranks. Rank '+(index+1)+' becomes '+pair(w[index])+'.'):t('在原始时间与容差下，禁用这一对会少配一对。','Removing this pair costs one match at the original timestamps and window.'))
    const sc=r.scenario
    let proof
    if(s==='fixed')proof=t('每个时差独立变化 ±','Changing each delay independently by up to ±')+ns(r.jitter_ns)+t(' ms，重新检查窗口并优化后，所有最优方案都仍含这一对。',' ms and optimizing again always keeps this pair.')
    else if(s==='unknown')proof=({budget:t('扩窗后的候选超出计算预算。','Expanded graph exceeds the budget.'),capacity:t('误差可能改变整段配对数，目前无法给出这对的保证。','The block capacity can change. This pair is unresolved.'),exchange:t('较大区间的代价界不足以证明这对稳定。','The cost bound for this large block is inconclusive.')})[r.guard[index]]
    else if(sc){
      const where='A'+sc.a.join('–')+' × B'+sc.b.join('–')
      const low=sc.lower_on.slice(0,6).map(pair).join(', ')+(sc.lower_on.length>6?' …':'')
      proof=t('反例范围 ','Counterexample block ')+where+t('。','.')+(low?t('将 '+low+' 的绝对时差各减小 '+ns(r.jitter_ns)+' ms，最低到零。',' Decrease the absolute delays of '+low+' by '+ns(r.jitter_ns)+' ms, down to zero.'):'')+t('区间内其余时差绝对值各增加 '+ns(r.jitter_ns)+' ms。剔除超窗项后，至少有一个最优解不含选中对。完整行号见 JSON。',' Increase the remaining absolute delays by '+ns(r.jitter_ns)+' ms. After removing out-of-window edges, an optimum excludes this pair. Full rows in JSON.')
    }else proof=t('不需扰动。上面的替代方案与原方案等优。','No perturbation needed. The alternative is equally good.')
    text('proof',proof)
  }
  $('table').replaceChildren()
  for(const i of all.slice(page*9,page*9+9)){
    const elm=document.createElement('button'), p=r.rows[i]
    elm.className='row';elm.setAttribute('aria-pressed',i===index)
    elm.innerHTML='<span>'+p[0]+' → '+p[1]+'</span><span>'+ns(p[2])+'</span><span>'+ns(p[3])+'</span><span class="'+state(i)+'">'+label(state(i))+'</span>'
    elm.onclick=()=>run(i)
    $('table').append(elm)
  }
  text('pages',(all.length?page+1:0)+' / '+Math.ceil(all.length/9)+' · ms')
  $('prev').disabled=!page;$('next').disabled=(page+1)*9>=all.length
}
function download(name,content,type){
  const link=document.createElement('a')
  link.href=URL.createObjectURL(new Blob([content],{type}))
  link.download=name;link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),2500)
}
$('save').onclick=()=>download('pairscope-margins.json',JSON.stringify(result,null,2),'application/json')
$('export').onclick=()=>{
  const out=['rank,a_line,b_line,delta_ns,margin_ns,guard,decided']
  result.rows.forEach((row,i)=>{if(result.certified[i])out.push([i+1,...row,'fixed',true].join(','))})
  download('pairscope-stable.csv',out.join('\n')+'\n','text/csv')
}
$('prev').onclick=()=>{page--;draw()}
$('next').onclick=()=>{page++;draw()}
$('filter').onchange=()=>{if(result)run(-1,true)}
$('lang').onclick=()=>{zh=!zh;labels();if(result)draw()}
$('sample').onchange=load
$('edit').onclick=()=>{$('import').hidden=!$('import').hidden}
$('run').onclick=()=>run(index)
function custom(){
  $('sample').value='own';$('import').hidden=false;clear();labels()
}
for(const id of ['a','b']){
  $(id).oninput=()=>{reads[id]++;custom()}
  $(id+'f').onchange=async e=>{
    const f=e.target.files[0];if(!f)return
    const n=++reads[id];e.target.value='';custom()
    try{
      if(f.size>16777216)throw Error()
      const txt=new TextDecoder('utf-8',{fatal:true}).decode(await f.arrayBuffer())
      if(n===reads[id]){$(id).value=txt;clear()}
    }catch{if(n===reads[id]){clear();text('message',t('请用 16 MiB 内的 UTF-8 文件，保留了原输入。','Use UTF-8 up to 16 MiB. Previous input retained.'))}}
  }
}
$('unit').onchange=custom
for(const id of ['tol','off','jitter'])$(id).oninput=()=>{clear();labels()}
addEventListener('resize',()=>{if(result&&result.rows[index]&&!$('diagram').hidden)diagram()})
load()
})()
