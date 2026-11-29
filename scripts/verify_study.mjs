// Reconcile a real downloaded study against the independent retained JS engine.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { zero, apply } from '../core.js';
const file = process.argv[2] || 'evidence/browser-study.json';
const raw = readFileSync(file),
  row = JSON.parse(raw),
  r = row.report;
assert.equal(row.status, 'complete');
assert.equal(r.circuit.qubits, r.config.qubits);
let state = zero(r.qubits),
  maximum = 0;
for (const gate of r.circuit.gates) state = apply(state, gate);
assert.equal(r.state.length, state.length / 2);
for (let i = 0; i < r.state.length; i++) {
  const error = Math.hypot(state[2 * i] - r.state[i][0], state[2 * i + 1] - r.state[i][1]);
  maximum = Math.max(maximum, error);
  assert.ok(error < 1e-11);
}
for (const kernel of r.kernels) {
  const sorted = [...kernel.samples_us].sort((a, b) => a - b),
    n = sorted.length;
  const median = n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  assert.equal(n, r.trials);
  assert.equal(kernel.median_us, median);
  assert.equal(kernel.min_us, sorted[0]);
  assert.equal(kernel.max_us, sorted.at(-1));
}
let csvRows = null;
if (process.argv[3]) {
  const lines = readFileSync(process.argv[3], 'utf8').trimEnd().split('\n');
  assert.equal(lines.shift(), 'basis,index,real,imaginary,probability');
  assert.equal(lines.length, r.state.length);
  lines.forEach((line, index) => {
    const [bits, i, re, im, p] = line.split(',');
    assert.equal(Number(i), index);
    assert.equal(bits, index.toString(2).padStart(r.qubits, '0'));
    assert.equal(Number(re), r.state[index][0]);
    assert.equal(Number(im), r.state[index][1]);
    assert.equal(Number(p), Number(re) ** 2 + Number(im) ** 2);
  });
  csvRows = lines.length;
}
const proof = {
  schema: 1,
  study_id: row.id,
  file,
  file_sha256: createHash('sha256').update(raw).digest('hex'),
  complex_amplitudes_compared: r.state.length,
  maximum_absolute_amplitude_error: maximum,
  timing_samples_checked: r.kernels.reduce((n, k) => n + k.samples_us.length, 0),
  csv_rows_checked: csvRows,
  scope:
    'Unchanged independent JS state arithmetic plus direct statistics/CSV reconciliation. No native timing samples invented or normalized.',
};
writeFileSync(
  process.argv[4] || 'evidence/browser-oracle.json',
  JSON.stringify(proof, null, 2) + '\n',
);
console.log(JSON.stringify(proof));
