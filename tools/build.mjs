// Compile once and wrap the compiler's CommonJS artifact for file://, Node and Web Workers.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
process.chdir(root);
execFileSync('moon', ['build','--target','js','--release'], {stdio:'inherit'});
const source = readFileSync('_build/js/release/build/bridge/bridge.js','utf8');
for (const name of ['analyze', 'analyze_auto', 'analyze_exact', 'score_events', 'margins']) {
  if (!source.includes('exports.'+name+' =')) throw Error('Missing bridge export: '+name);
}
mkdirSync('web',{recursive:true});
const pre = '// Generated from PairScope MoonBit sources. MIT. Includes MoonBit core runtime.\n' +
  '(() => {\nfunction install() {\n"use strict";\nconst exports = {};\n';
// Serialize only this self-contained compiler wrapper into the offline worker.
// A file:// page cannot rely on importScripts or a second same-origin file.
const post = [
  '', 'globalThis.pairScopeAnalyze = exports.analyze;',
  'globalThis.pairScopeAnalyzeAuto = exports.analyze_auto;',
  'globalThis.pairScopeAnalyzeExact = exports.analyze_exact;',
  'globalThis.pairScopeScoreEvents = exports.score_events;',
  'globalThis.pairScopeMargins = exports.margins;',
  '}', 'install();',
  'if (typeof window !== "undefined") window.pairScopeInstall = install;',
  '})();', '',
].join('\n');
writeFileSync('web/engine.js', pre+source+post, 'utf8');

