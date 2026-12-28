// No external files, network imports or toolchain required at run time.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
process.chdir(fileURLToPath(new URL('../',import.meta.url)))
const read = path => readFileSync(path,'utf8')
function bundle(input,style,app,output) {
  let html=read('web/'+input)
  const scripts=['engine.js',app].map(file=>{
    const tag='<script defer src="'+file+'"></script>'
    if (!html.includes(tag)) throw Error('Missing '+tag)
    html=html.replace(tag,'')
    return '<script>\n'+read('web/'+file).replace(/<\/script/gi,'<\\/script')+'\n</script>'
  }).join('\n')
  const notices=['LICENSE','licenses/MoonBit-Core-LICENSE','licenses/MoonBit-Core-NOTICE']
    .map(file=>file+'\n'+read(file)).join('\n\n').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  html=html.replace('<link rel="stylesheet" href="'+style+'">',()=>'<style>'+read('web/'+style)+'</style>')
    .replace('</body>',()=>scripts+'\n<pre hidden id="licenses">'+notices+'</pre>\n</body>')
  if (/<script [^>]*src=|<link [^>]*stylesheet/i.test(html)) throw Error('Asset still linked')
  mkdirSync('dist',{recursive:true})
  writeFileSync('dist/'+output,html,'utf8')
  console.log('dist/'+output)
}
bundle('index.html','style.css','ui.js','PairScope.html')
bundle('events.html','events.css','events.js','index.html')
bundle('review.html','review.css','review.js','review.html')

