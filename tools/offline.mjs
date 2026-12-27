// No external files, network imports or toolchain required at run time.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
process.chdir(fileURLToPath(new URL('../',import.meta.url)))
const read = path => readFileSync(path,'utf8')
let html=read('web/index.html')
const scripts=['engine.js','ui.js'].map(file=>{
  const tag='<script defer src="'+file+'"></script>'
  if (!html.includes(tag)) throw Error('Missing '+tag)
  html=html.replace(tag,'')
  return '<script>\n'+read('web/'+file).replace(/<\/script/gi,'<\\/script')+'\n</script>'
}).join('\n')
const notices=['LICENSE','licenses/MoonBit-Core-LICENSE','licenses/MoonBit-Core-NOTICE']
  .map(file=>file+'\n'+read(file)).join('\n\n').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
html=html.replace('<link rel="stylesheet" href="style.css">',()=>'<style>'+read('web/style.css')+'</style>')
  .replace('</body>',()=>scripts+'\n<pre hidden id="licenses">'+notices+'</pre>\n</body>')
if (/<script [^>]*src=|<link [^>]*stylesheet/i.test(html)) throw Error('Asset still linked')
mkdirSync('dist',{recursive:true})
writeFileSync('dist/PairScope.html',html,'utf8')
console.log('dist/PairScope.html')

