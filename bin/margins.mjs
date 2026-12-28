#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { input } from './input.mjs'
import '../web/engine.js'

const help = `PairScope · counterfactual alignment and timing certificates
  node bin/margins.mjs A.csv B.csv --tolerance 20 [--jitter 0.5] [--offset=-3]
    [--unit s|ms|us|ns] [--rank 1] [--format json|csv|accepted]

Input timestamps default to ms. Tolerance, relative jitter and B offset are
always in ms. Rank is one-based. The JSON witness excludes the requested
pair and preserves the maximum count at the original window when possible.
Use --format accepted to export only certified source-line pairs. Timing
stability cannot establish the identity of the underlying events.`

function main(args) {
  for(let i=0;i<args.length && args[i]!=='--';i++)
    if(args[i]==='--offset' && /^-[.\d]/.test(args[i+1]))args.splice(i,2,'--offset='+args[i+1])
  const { values:v, positionals, tokens } = parseArgs({ args, tokens:true, allowPositionals:true, options:{
    unit:{type:'string',default:'ms'}, tolerance:{type:'string'}, offset:{type:'string',default:'0'},
    jitter:{type:'string',default:'0'}, rank:{type:'string'}, format:{type:'string',default:'json'},
    help:{type:'boolean',short:'h'}
  }})
  if(v.help){console.log(help);return}
  const seen=new Set()
  for(const t of tokens)if(t.kind==='option'){
    if(seen.has(t.name))throw Error('Duplicate option --'+t.name)
    seen.add(t.name)
  }
  if(positionals.length!==2 || !v.tolerance || v.rank==='' || !['json','csv','accepted'].includes(v.format)
    || (v.rank && v.format!=='json'))throw Error(help)
  const raw=globalThis.pairScopeMargins(input(positionals[0],'A'),input(positionals[1],'B'),
    v.unit,v.tolerance,v.offset,v.jitter,v.rank??'')
  const r=JSON.parse(raw)
  if(r.error)throw Error(r.error)
  if(v.format==='json'){console.log(raw);return}
  const lines=['rank,a_line,b_line,delta_ns,margin_ns,guard,decided']
  for(const [i,row] of r.rows.entries()){
    if(v.format==='accepted'&&!r.certified[i])continue
    lines.push([i+1,...row,r.guard[i],r.decided[i]].join(','))
  }
  console.log(lines.join('\n'))
}
function fail(e){console.error('margins: '+e.message);process.exitCode=2}
process.stdout.on('error',fail)
try {main(process.argv.slice(2))}catch(e){fail(e)}
