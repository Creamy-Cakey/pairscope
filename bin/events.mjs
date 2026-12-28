#!/usr/bin/env node
// Same MoonBit binary for one recording or a stream of isolated trials.
import { parseArgs } from 'node:util'
import { once } from 'node:events'
import { input } from './input.mjs'
import '../web/engine.js'

const help = `PairScope · score independent point events
  node bin/events.mjs reference.csv detections.csv --tolerance 50 [--unit ms] [--offset=-1] [--format json|text]
  node bin/events.mjs --batch < trials.jsonl

One recording, observed span and event class per trial. Input units ns, us, ms,
s or tick. Tolerance and offset are in ms for clock input and whole ticks for
tick input. Blank recordings are valid. A missing file is an error.
Batch takes one JSON object per line with reference and detections as CSV
text, unit, tolerance, and optional offset. Use strings to preserve precision.
Writes one JSON result per trial, in order. On any input error the process
exits 2; discard any earlier output from that batch.`

function score({reference,detections,unit='ms',tolerance,offset='0',...other}) {
  if (Object.keys(other).length || [reference,detections,unit,tolerance,offset].some(x=>typeof x!=='string'))
    throw Error('Expected reference, detections and tolerance strings. Unknown keys are not accepted.')
  if (Buffer.byteLength(reference)>16777216 || Buffer.byteLength(detections)>16777216)
    throw Error('Each stream must be at most 16 MiB.')
  const raw=globalThis.pairScopeScoreEvents(reference,detections,unit,tolerance,offset)
  const r=JSON.parse(raw)
  if (r.error) throw Error(r.error)
  return {r,raw}
}

// Split bytes before decoding. A lossy UTF-8 reader can turn a malformed
// label/comment into U+FFFD and let a corrupt trial score successfully.
// CR and LF never occur inside a valid multibyte code point. Buffer only
// the unfinished line, including a code point split across input chunks.
async function* trialLines(input) {
  let pieces=[], afterCR=false
  for await (const chunk of input) {
    let start=0
    for (let i=0;i<chunk.length;i++) {
      const byte=chunk[i]
      if (afterCR && byte===10) {
        start=i+1
        afterCR=false
        continue
      }
      afterCR=byte===13
      if (!afterCR && byte!==10) continue
      const tail=chunk.subarray(start,i)
      yield pieces.length ? Buffer.concat([...pieces,tail]) : tail
      pieces=[]
      start=i+1
    }
    if(start<chunk.length)pieces.push(chunk.subarray(start))
  }
  if(pieces.length)yield Buffer.concat(pieces)
}

async function main(args) {
  if(args.length===1 && args[0]==='--batch') {
    const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true})
    let n=0
    for await (const bytes of trialLines(process.stdin)) {
      n++
      let line
      try { line=decoder.decode(bytes) }
      catch { throw Error('trial '+n+': invalid UTF-8') }
      try {
        const {raw}=score(JSON.parse(line))
        if (!process.stdout.write(raw+'\n')) await once(process.stdout,'drain')
      } catch(e) { throw Error('trial '+n+': '+(e instanceof SyntaxError?'invalid JSON':e.message)) }
    }
    if(!n)throw Error('Empty batch.')
    return
  }
  for(let i=0;i<args.length;i++){
    if(args[i]==='--')break
    if(args[i]==='--offset' && /^-[.\d]/.test(args[i+1]))args.splice(i,2,'--offset='+args[i+1])
  }
  const {values,positionals,tokens}=parseArgs({args,allowPositionals:true,tokens:true,options:{
    help:{type:'boolean',short:'h'},unit:{type:'string'},format:{type:'string',default:'json'},
    tolerance:{type:'string'},offset:{type:'string'},
  }})
  if(values.help){console.log(help);return}
  const seen=new Set()
  for (const t of tokens) if(t.kind==='option'){
    if(seen.has(t.name))throw Error('Duplicate option --'+t.name)
    seen.add(t.name)
  }
  if (positionals.length!==2 || !['text','json'].includes(values.format) || values.tolerance===undefined) throw Error(help)
  const {r,raw}=score({reference:input(positionals[0],'A'),detections:input(positionals[1],'B'),
    unit:values.unit,tolerance:values.tolerance,offset:values.offset})
  if(values.format==='json'){console.log(raw);return}
  const fmt=x=>x==null?'—':x.toFixed(4)
  console.log('TP='+r.tp+' FP='+r.fp+' FN='+r.fn+'  contested FP='+r.contested.length+'  ambiguous ranks='+(r.tp-r.forced_count))
  console.log('precision='+fmt(r.precision)+'  recall='+fmt(r.recall)+'  F1='+fmt(r.f1))
  console.log('signed p50='+(r.p50_signed??'—')+'  absolute p95='+(r.p95_absolute??'—')+'  ['+r.distance_unit+']')
}
function fail(e){console.error('events: '+e.message);process.exitCode=2}
process.stdout.on('error',fail)
main(process.argv.slice(2)).catch(fail)
