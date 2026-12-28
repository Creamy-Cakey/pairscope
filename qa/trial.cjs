// Optional browser test. Build both pages and run tools/trial.py first.
const { chromium }=require('playwright')
const assert=require('node:assert/strict')
const {resolve,join}=require('node:path')
const {pathToFileURL}=require('node:url')
const fs=require('node:fs')
async function main(browser){
  const remote=process.argv[2]
  const base=remote||pathToFileURL(resolve('dist/site/index.html')).href
  const context=await browser.newContext({offline:!remote,serviceWorkers:'block',acceptDownloads:true,locale:'en-US'})
  const p=await context.newPage(), errors=[]
  p.setDefaultTimeout(13000)
  p.on('pageerror',x=>errors.push(x.message))
  p.on('request',r=>{if(!/^(blob:|file:|data:)/.test(r.url()) && !r.url().startsWith(base))errors.push(r.url())})
  await p.goto(base+'#swing')
  const check=async (selector,re)=>assert.match(await p.innerText(selector),re)
  const click=async selector=>p.click(selector)
  const view=async w=>{
    await p.setViewportSize({width:w,height:920})
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow at '+w)
  }
  const shot=async name=>{
    if(process.env.PAIRSCOPE_SHOTS)await p.screenshot({path:join(process.env.PAIRSCOPE_SHOTS,name+'.png'),fullPage:true})
  }
  await check('#scores',/85\.7%/)
  await check('#note',/1 of 3/)
  await check('#extra',/Contested B rows/)
  for(const w of [1366,1000,865,768,430,390,320]){
    await view(w);if(w===1366||w===390)await shot('swing-'+w)
  }
  await click('#presets button:nth-child(2)')
  await check('#totals',/Hits 2/)
  await click('[data-demo=quake]')
  await check('#scores',/66\.7%/)
  await check('#credit',/CC BY/)
  await click('#presets button:first-child')
  await check('#totals',/Hits 0/)
  await click('[data-demo=ticks]')
  await check('#scores',/100\.0%/)
  await click('#presets button:first-child')
  await check('#scores',/66\.7%/)
  await click('#lang')
  await check('#scores',/召回率/)
  await click('[data-demo=swing]')
  await view(1366);await shot('swing-zh')
  await click('[data-demo=own]');await click('#run')
  await check('#scores',/—/)
  assert(!await p.isVisible('#credit'))
  await p.fill('#ref','time\n10\n0')
  await click('#run');await check('#message',/倒退/)
  assert(await p.isDisabled('#json'))
  await p.fill('#ref','time\n10\n20')
  await p.fill('#det','15')
  await click('#run');await check('#note',/1 个有/)
  const [dl]=await Promise.all([p.waitForEvent('download'),click('#json')])
  const result=JSON.parse(fs.readFileSync(await dl.path(),'utf8'))
  assert.deepEqual([result.tp,result.fp,result.fn,result.forced_count],[1,0,1,0])
  assert.deepEqual(result.pairs,[[2,1,'5000000',2]])
  for(const id of ['ref','det']){
    await p.setInputFiles('#'+id+'File',{name:'data.csv',mimeType:'text/csv',buffer:Buffer.from('0\n'.repeat(50000))})
    await p.waitForFunction(id=>document.getElementById(id).value.length===100000,id)
  }
  await click('#run');await p.waitForSelector('#scores')
  await check('#totals',/50000/)
  await click('#next');await check('#plot',/A7/)
  await click('#run');await click('[data-demo=quake]');await check('#totals',/命中 1/)
  await view(320)
  assert.equal(await p.isVisible('#kit'),Boolean(remote))
  await click('#old');await p.waitForSelector('#diagram svg')
  for(const w of [1366,768,421,390,320])await view(w)
  if(remote){await click('#events-link');await check('#scores',/85\.7%/)}
  assert.deepEqual(errors,[])
  console.log('Trial passed: bilingual, 7 widths, controls, privacy, files, 50k rows, cancellation, download, navigation')
}
;(async()=>{
  const browser=await chromium.launch({channel:process.env.PAIRSCOPE_BROWSER||undefined,headless:true,args:['--disable-background-networking','--disable-component-update']})
  try{await main(browser)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
