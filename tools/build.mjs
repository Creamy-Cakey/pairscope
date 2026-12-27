// Compile once and wrap the compiler's CommonJS artifact for file://, Node and Web Workers.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
process.chdir(root);
execFileSync('moon', ['build','--target','js','--release'], {stdio:'inherit'});
const source = readFileSync('_build/js/release/build/bridge/bridge.js','utf8');
if (!source.includes('exports.analyze')) throw Error('The compiler did not expose the analyze entry point.');
mkdirSync('web',{recursive:true});
const pre = '// Generated from PairScope MoonBit sources. MIT. Includes MoonBit core runtime.\n' +
  '(() => {\n"use strict";\nconst exports = {};\n';
const post = '\nglobalThis.pairScopeAnalyze = exports.analyze;\n})();\n';
writeFileSync('web/engine.js', pre+source+post, 'utf8');

