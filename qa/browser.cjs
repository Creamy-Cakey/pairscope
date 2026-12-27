// Optional end-to-end test: Playwright + Chromium, run after tools/offline.mjs.
// Set PAIRSCOPE_BROWSER=msedge to use an installed Edge instead.
const {chromium}=require("playwright");
const assert=require("node:assert/strict");
const {pathToFileURL}=require("node:url");
const path=require("node:path");
const fs=require("node:fs");
const {execFileSync}=require("node:child_process");
const app=path.resolve(process.argv[2] || "dist/PairScope.html");
const capture=process.env.PAIRSCOPE_SHOTS;

async function run(browser) {
  const context=await browser.newContext({offline:true,acceptDownloads:true,serviceWorkers:"block",viewport:{width:1366,height:900}});
  const page=await context.newPage(), errors=[];
  page.setDefaultTimeout(12000);
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",r=>{if(!/^(file|blob):/.test(r.url()))errors.push(r.url())});
  let workers=0;
  page.on("worker",()=>workers++);
  const wait=async selector=>page.waitForSelector(selector,{state:"visible"});
  const check=async (selector,pattern)=>assert.match(await page.innerText(selector),pattern,selector);
  const shot=async name=>{
    if(capture)await page.screenshot({path:path.join(capture,name+".png"),fullPage:true});
  };
  async function getReport(name) {
    await page.click("#export");
    const [download]=await Promise.all([page.waitForEvent("download"), page.click("#json")]);
    assert.equal(download.suggestedFilename(),name);
    const raw=fs.readFileSync(await download.path(),"utf8");
    if(name==="pairscope.json") {
      execFileSync(process.execPath,[path.join(__dirname,"verify.mjs"),"-"],{input:raw,windowsHide:true});
    }
    return JSON.parse(raw);
  }
  async function enter(left,right,tol,unit="ns") {
    await page.click("#import");
    for(const [id,text] of Object.entries({left,right})){
      await page.setInputFiles("#"+id+"-file",{name:id+".csv",mimeType:"text/csv",buffer:Buffer.from(text)});
      await page.waitForFunction(id=>document.getElementById(id+"-name").textContent.includes(id+".csv"),id);
      if(text.length>16384)assert((await page.inputValue("#"+id)).length<=1000,"bounded preview");
    }
    await page.fill("#start-tol",tol);
    await page.selectOption("#unit",unit);
    await page.click("#apply");
  }
  await page.goto(pathToFileURL(app).href);
  await wait("#diagram svg");
  await page.selectOption("#example","dense");
  await wait("#summary");
  assert.ok(workers>0,"the local worker must actually run");
  await check("#max-pairs",/10,000/);
  await check("#min-window",/0\.012 ms/);
  await check("#below",/833 对/);
  for(const s of ["#details","#strategies","#timeline"]) assert(!await page.isVisible(s));
  await page.click("#export");
  assert(!await page.isVisible("#csv"));
  await page.keyboard.press("Escape");
  const saved=await getReport("pairscope-summary.json");
  assert.equal(saved.edges,599100);
  assert.deepEqual([saved.count,saved.tight_edges,saved.tight_ns,saved.below_count],[10000,10000,"12000",9167]);
  assert(!saved.left && !saved.optimal);
  for(const width of [1366,1024,981,920,768,430,390,360,320]){
    await page.setViewportSize({width,height:880});
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"overflow at "+width);
    const sizes=await page.evaluate(()=>["#spark","#spark svg"].map(s=>document.querySelector(s).getBoundingClientRect().width));
    assert(sizes[0]>0 && Math.abs(sizes[0]-sizes[1])<1,"sparkline at "+width);
    if(width===1366 || width===390)await shot("dense-"+width);
  }
  await page.setViewportSize({width:1366,height:900});
  await page.click("#restore");
  await wait("#details");
  assert.equal(await page.inputValue("#tol"),"0.012");
  assert.equal(await page.getAttribute("[data-policy=optimal]","aria-pressed"),"true");
  const detail=await getReport("pairscope.json");
  assert.equal(detail.optimal.count,saved.count);
  assert.equal(detail.edges,saved.tight_edges);
  const locate=async line=>{
    await page.fill("#line",String(line));await page.press("#line","Enter");
    await wait("#line-note");
  };
  await locate(9999);
  await check("#rows tr.located td:first-child",/^9999$/);
  assert(await page.isVisible('#diagram [data-a="9998"]'));
  await page.setViewportSize({width:390,height:880});
  await page.waitForTimeout(100);
  assert(await page.isVisible('#diagram [data-a="9998"]'));
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.setViewportSize({width:1366,height:900});
  await page.waitForTimeout(100);
  await shot("restored");
  await page.click("#reset");
  await wait("#summary");

  // Terminate the request mid-flight. Earlier messages must not overwrite
  // the replacement example or allow exporting stale data.
  await page.evaluate(()=>{
    const id=s=>document.getElementById(s);
    id("restore").click();
    if(!id("export").disabled)throw Error("stale export");
    id("example").value="reuse";
    id("example").dispatchEvent(new Event("change"));
  });
  await wait("#strategies");
  await page.waitForTimeout(200);
  await check("#source",/A 轨 2 帧/);
  assert.equal((await getReport("pairscope.json")).optimal.count,2);

  await enter("0\n".repeat(50000),"0\n".repeat(50000),"0");
  await wait("#summary");
  await check("#now-edges",/2,500,000,000/);
  await check("#route-title",/仅能生成摘要/);
  assert(!await page.isVisible("#restore"));
  assert(await page.isDisabled("#tight"));
  await shot("all-equal");
  await page.fill("#tol","-1");await wait("#error");
  assert(await page.isDisabled("#export"));
  await page.click("#reset");
  await wait("#export:enabled");
  await enter("1\n".repeat(1000)+"0","1\n".repeat(501),"0");
  await wait("#import-error");
  await check("#import-error",/1001.*倒退/);
  await page.click("#importer .dialog-foot .close");
  assert.equal((await getReport("pairscope-summary.json")).edges,2500000000);

  // A 1 ns shift can decide whether the final edge is admitted.
  await enter("0\n".repeat(1000)+"100","0\n".repeat(500)+"101","0.000001");
  await page.waitForFunction(()=>document.querySelector("#max-pairs").textContent==="501");
  await check("#now-edges",/500,001/);
  await page.fill("#tol","0");
  await wait("#details");
  await check("#source",/500,000 个候选/);
  await page.click("#export");
  assert(await page.isVisible("#csv"));
  await page.keyboard.press("Escape");
  const withHeader="timestamp\n# note\n\n"+Array.from({length:30},(_,i)=>i).join("\n");
  await enter(withHeader,withHeader,"0");
  await page.waitForFunction(()=>document.querySelector("#source").textContent.includes("A 轨 30 帧"));
  await locate(2);
  await check("#line-note",/没有时间戳/);
  await locate(33);
  await check("#rows tr.located td:first-child",/^33$/);
  await check("#line-note",/A30/);
  await page.selectOption("#example","reuse");
  await page.waitForFunction(()=>document.querySelector("#source").textContent.includes("A 轨 2 帧"));
  await page.click("[data-policy=greedy]");
  await page.click("#tight");
  assert.equal(await page.inputValue("#tol"),"3");
  assert.deepEqual(errors,[]);
  console.log("Offline UI passed · 9 widths · "+workers+" workers · mode switches, cancellation, validation, exports, verification, 2.5B edges");
}
(async()=>{
  const browser=await chromium.launch({channel:process.env.PAIRSCOPE_BROWSER||undefined,headless:true,
    args:["--disable-background-networking","--disable-component-update"]});
  try {await run(browser)} finally {await browser.close()}
})().catch(e=>{console.error(e.stack.slice(0,1800));process.exitCode=1});
