// Thin adapter for the public timestamp fixture. All pairing runs in the MoonBit build.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { deepStrictEqual } from 'node:assert';

const commit = 'f2e6f51cdc8d067655d90a78c06261378e07e8f3';
const source = 'https://raw.githubusercontent.com/raulmur/ORB_SLAM2/' + commit +
  '/Examples/RGB-D/associations/fr1_xyz.txt';
const sha256 = 'c2de8a268d1a4273b6764f774cc8c829b352eb1179b195078bf5180f23dce23a';
const cases = [['10', '0'], ['15', '0'], ['16', '0'], ['17', '0'], ['18', '0'], ['20', '0'], ['20', '-2']];
const usage = 'node bench/replay.mjs ../research/fr1_xyz.txt [--json]';
const caveat = '外部文件已预先配对。这里只对时间戳重新匹配，无法推断原始采集的丢帧率或图像是否对应。最后一行人为将深度时间提前 2 ms。';

async function main() {
  const [file, flag, ...extra] = process.argv.slice(2);
  if (file === '--help') {
    console.log([usage, source, sha256].join('\n'));
    return;
  }
  if (!file || file.startsWith('-') || (flag && flag !== '--json') || extra.length) {
    throw Error(usage);
  }
  const raw = readFileSync(file);
  if (createHash('sha256').update(raw).digest('hex') !== sha256) {
    throw Error('输入文件与固定版本的 SHA-256 不符，请按 bench/README.md 获取原始文件。');
  }
  const lines = raw.toString('ascii').trimEnd().split(/\r?\n/);
  const columns = lines.map(line => line.split(/\s+/));
  // Do not round Unix seconds through IEEE 754. Preserve the source decimal digits.
  const left = columns.map(row => row[0]).join('\n');
  const right = columns.map(row => row[2]).join('\n');
  await import('../web/engine.js').catch(e => {
    if (e.code === 'ERR_MODULE_NOT_FOUND') throw Error('找不到 web/engine.js，请先按项目 README 编译 MoonBit。');
    throw e;
  });
  const summary = cases.map(([tolerance, offset]) => {
    const result = JSON.parse(globalThis.pairScopeAnalyze(left, right, 's', tolerance, offset));
    if (result.error) throw Error(String(result.error));
    const compact = ({ count, distinct, reused, mean, max, total_ns }) =>
      ({ count, distinct, reused, mean_ms: mean, max_ms: max, total_ns });
    return {
      tolerance_ms: Number(tolerance), right_shift_ms: Number(offset), edges: result.edges,
      nearest: compact(result.nearest), greedy: compact(result.greedy), optimal: compact(result.optimal),
    };
  });
  // Independent integer reference obtained by scanning the full 792 × 792 prefix grid.
  // Columns: candidate edges, nearest hits, distinct hits, greedy pairs, optimal pairs,
  // and total absolute errors in nanoseconds for the three respective policies.
  const reference = [
    [605, 605, 605, 605, 605, '2531826000', '2531826000', '2531826000'],
    [754, 754, 754, 754, 754, '4379381000', '4379381000', '4379381000'],
    [775, 775, 774, 774, 774, '4705725000', '4689761000', '4689761000'],
    [795, 790, 787, 787, 787, '4953457000', '4904487000', '4904487000'],
    [807, 792, 789, 792, 792, '4987755000', '4990068000', '4990068000'],
    [879, 792, 789, 792, 792, '4987755000', '4990068000', '4990068000'],
    [905, 792, 771, 781, 792, '5986338000', '5809031000', '6030738000'],
  ];
  for (const [index, row] of summary.entries()) {
    const { edges, nearest: n, greedy: g, optimal: o } = row;
    deepStrictEqual([edges, n.count, n.distinct, g.count, o.count, n.total_ns, g.total_ns, o.total_ns],
      reference[index], '与独立参考结果不符，窗口与偏移量（ms）为 ' + cases[index].join(' / '));
    deepStrictEqual([n.reused, g.reused, o.reused], [n.count - n.distinct, 0, 0]);
  }
  // Deliberate stress window, not a physically meaningful camera tolerance.
  // Equal lengths and complete ordered matching force i -> i. Independently
  // derive the threshold from decimal microseconds in the source table.
  const us = value => BigInt(value.replace('.', ''));
  const peak = columns.reduce((max, row) => {
    const delta = us(row[0]) - us(row[2]);
    const d = delta < 0n ? -delta : delta;
    return d > max ? d : max;
  }, 0n);
  const auto = ms => JSON.parse(globalThis.pairScopeAnalyzeAuto(left, right, 's', ms, '0'));
  const dense = auto('30000');
  deepStrictEqual([dense.mode, dense.edges, dense.count, dense.tight_ns, dense.tight_edges, dense.below_count],
    ['summary', 792 * 792, 792, (peak * 1000n).toString(), 803, 791]);
  const restored = auto(dense.tight_ms.toFixed(6));
  const below = auto(((Number(dense.tight_ns) - 1) / 1e6).toFixed(6));
  deepStrictEqual([restored.edges, restored.optimal.count, below.edges, below.optimal.count],
    [dense.tight_edges, dense.count, 802, dense.below_count]);
  if (flag === '--json') {
    console.log(JSON.stringify({ source, sha256, rows: lines.length, caveat, summary, stress: dense }, null, 2));
    return;
  }
  const table = summary.map(({ tolerance_ms: t, right_shift_ms: s, edges, nearest: n, greedy: g, optimal: o }) =>
    '| ' + [t, s, edges, n.count, n.distinct, n.reused, g.count, o.count, o.count - g.count].join(' | ') + ' |');
  console.log([
    '## PairScope · ORB-SLAM2 fr1_xyz',
    '', '[' + lines.length + ' 行 RGB-D 时间戳](' + source + ')', '', caveat, '',
    '| 容差 ms | 右偏移 ms | 候选 | 近邻命中 | 不同右帧 | 重用次数 | 贪心 | 最优 | 多配对数 |',
    '| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |', ...table,
    '', '额外压力测试人为放宽至 30 秒，得到 '+dense.edges+' 个候选。收紧至 '+dense.tight_ms+
      ' ms 后剩 '+restored.edges+' 个候选，仍保留 '+restored.optimal.count+' 对。再少 1 ns 时剩 '+below.optimal.count+' 对。',
  ].join('\n'));
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
