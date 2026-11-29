// Independent state arithmetic from the preserved JavaScript implementation.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { zero, apply, GATES } from '../core.js';
const native = process.platform === 'win32' ? '.runtime/loom.exe' : '.runtime/loom';
const digest = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
let seed = 20261129,
  cases = 0,
  amplitudes = 0,
  maximum = 0;
function random() {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return (seed >>> 0) / 4294967296;
}
function run(n, gates) {
  const input =
    `${n} ${gates.length} 1 5\n` +
    gates.map((g) => `${g.kind} ${g.target} ${g.control ?? -1} ${g.angle ?? 0}`).join('\n') +
    '\n';
  const result = spawnSync(native, [], {
    input,
    encoding: 'utf8',
    maxBuffer: 24 * 1024 * 1024,
    timeout: 25000,
  });
  assert.equal(result.status, 0, result.stderr || String(result.error));
  const report = JSON.parse(result.stdout);
  let state = zero(n);
  for (const gate of gates) state = apply(state, gate);
  assert.equal(report.state.length, 2 ** n);
  for (let i = 0; i < report.state.length; i++) {
    const error = Math.hypot(
      state[2 * i] - report.state[i][0],
      state[2 * i + 1] - report.state[i][1],
    );
    maximum = Math.max(maximum, error);
    assert.ok(error < 1e-11, `case ${cases} amplitude ${i}: ${error}`);
    amplitudes++;
  }
  assert.equal(report.kernels.length, 3);
  for (const k of report.kernels) {
    assert.ok(k.max_amplitude_error < 1e-11);
    assert.ok(Math.abs(k.norm - 1) < 1e-11);
    assert.equal(k.samples_us.length, 5);
    assert.ok(k.samples_us.every((t) => Number.isFinite(t) && t >= 0));
  }
  const spans = report.fusion_spans;
  assert.equal(spans[0][0], 0);
  assert.equal(spans.at(-1)[1], gates.length - 1);
  for (let i = 0; i < spans.length; i++) {
    const [a, b] = spans[i];
    if (i) assert.equal(a, spans[i - 1][1] + 1);
    if (a !== b)
      assert.ok(
        gates
          .slice(a, b + 1)
          .every((g) => !['CX', 'CZ', 'SWAP'].includes(g.kind) && g.target === gates[a].target),
      );
  }
  cases++;
  return report;
}
// Every gate on non-trivial complex inputs, each ordered pair, both bit orders.
for (const n of [2, 3, 5])
  for (let target = 0; target < n; target++)
    for (const kind of GATES) {
      const prepared = Array.from({ length: n }, (_, q) => [
        { kind: 'RY', target: q, angle: 0.37 + q * 0.19 },
        { kind: 'RZ', target: q, angle: -0.91 + q * 0.23 },
      ]).flat();
      const controls = ['CX', 'CZ', 'SWAP'].includes(kind)
        ? Array.from({ length: n }, (_, q) => q).filter((q) => q !== target)
        : [-1];
      for (const control of controls)
        run(n, [
          ...prepared,
          {
            kind,
            target,
            ...(control >= 0 ? { control } : {}),
            ...(['RX', 'RY', 'RZ'].includes(kind) ? { angle: -2.7 } : {}),
          },
        ]);
    }
// Mixed seeded circuits exercise fusion barriers, signs and execution order.
for (let i = 0; i < 160; i++) {
  const n = 2 + (i % 7),
    gates = [];
  for (let j = 0; j < 32 + (i % 49); j++) {
    const kind = GATES[Math.floor(random() * GATES.length)],
      target = Math.floor(random() * n),
      g = { kind, target };
    if (['RX', 'RY', 'RZ'].includes(kind)) g.angle = (random() * 2 - 1) * 8 * Math.PI;
    if (['CX', 'CZ', 'SWAP'].includes(kind)) {
      g.control = (target + 1 + Math.floor(random() * (n - 1))) % n;
    }
    gates.push(g);
  }
  run(n, gates);
}
for (const n of [2, 8, 12, 16]) {
  const ghz = [
    { kind: 'H', target: 0 },
    ...Array.from({ length: n - 1 }, (_, q) => ({ kind: 'CX', control: q, target: q + 1 })),
  ];
  const r = run(n, ghz);
  assert.ok(Math.abs(r.state[0][0] - Math.SQRT1_2) < 1e-14);
  assert.ok(Math.abs(r.state.at(-1)[0] - Math.SQRT1_2) < 1e-14);
}
const rotations = Array.from({ length: 256 }, (_, i) => ({
  kind: ['RX', 'RY', 'RZ'][i % 3],
  target: i % 2,
  angle: (random() * 2 - 1) * Math.PI,
}));
const inverse = run(2, [
  ...rotations,
  ...rotations.toReversed().map((g) => ({ ...g, angle: -g.angle })),
]);
assert.ok(Math.abs(inverse.state[0][0] - 1) < 1e-12);
const rejected = [
  '0 1 1 5\nH 0 -1 0',
  '17 1 1 5\nH 0 -1 0',
  '2 0 1 5\n',
  '2 1 0 5\nH 0 -1 0',
  '2 1 1 4\nH 0 -1 0',
  '2 1 1 5\nBOGUS 0 -1 0',
  '2 1 1 5\nCX 0 0 0',
  '2 1 1 5\nRX 0 -1 nan',
  '2 1 1 5\nH 2 -1 0',
  '2 1 1 5\nH 0 -1 0\nextra',
  '16 512 256 31\n',
];
for (const input of rejected) {
  const r = spawnSync(native, [], { input, encoding: 'utf8', timeout: 5000 });
  assert.notEqual(r.status, 0);
  assert.ok(r.stderr.trim());
}
const report = {
  schema: 1,
  checked_at: new Date().toISOString(),
  cases,
  complex_amplitudes_compared: amplitudes,
  maximum_absolute_amplitude_error: maximum,
  invalid_inputs_rejected: rejected.length,
  oracle:
    'Unchanged core.js, Float64Array complex arithmetic; native kernels use std::complex<double>.',
  native_sha256: digest(native),
  oracle_sha256: digest('core.js'),
  scope:
    'Authored deterministic circuits; no hardware measurements. Native in-place/fused states are checked against native reference internally before timing; reference is reconciled independently here.',
};
mkdirSync('evidence', { recursive: true });
writeFileSync(
  process.argv[2] || 'evidence/native-oracle.json',
  JSON.stringify(report, null, 2) + '\n',
);
console.log(JSON.stringify(report));
