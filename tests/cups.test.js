import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { qasm, simulate } from '../core.js';
import { page } from '../cups/build.mjs';
import { SIZES, after, average, best, chance, flip, fresh, gates, lift, mirror, ordinary, peek } from '../cups/cups.js';

const near = (a, b, by = 1e-12) => assert.ok(Math.abs(a - b) < by, `${a} ${b}`);
const run = (cups, list) => simulate({ qubits: Math.log2(cups), gates: list, shots: 1, seed: 1 }).frames.at(-1).probabilities;

test('flags match the formula for this kind of search', () => {
  for (const cups of SIZES) {
    const angle = Math.asin(1 / Math.sqrt(cups));
    let flags = fresh(cups);
    for (let k = 0; k < 40; k++) {
      near(chance(flags, 3), Math.sin((2 * k + 1) * angle) ** 2);
      near(flags.reduce((sum, f) => sum + f * f, 0), 1);
      flags = peek(flags, 3);
    }
  }
});

test('every cup works out the same as real gates, for every place the duck can be', () => {
  for (const cups of [4, 8])
    for (let duck = 0; duck < cups; duck++) {
      let flags = fresh(cups);
      for (let k = 0; k <= 2; k++) {
        run(cups, gates(cups, duck, k)).forEach((p, i) => near(p, chance(flags, i)));
        flags = peek(flags, duck);
      }
    }
});

test('one peek never misses with four cups', () => {
  for (let duck = 0; duck < 4; duck++) for (const random of [0, 0.3, 0.7, 0.999999]) assert.equal(lift(peek(fresh(4), duck), random), duck);
});

test('stopping points and the numbers the page quotes', () => {
  assert.deepEqual(SIZES.map(best), [1, 2, 3, 6]);
  for (const cups of SIZES) {
    const k = best(cups);
    assert.ok(after(cups, k) > 0.94 && after(cups, k + 1) < after(cups, k));
    assert.ok(after(cups, k) > ordinary(cups, k) * 1.9);
  }
  assert.equal(Math.round((Math.PI / 4) * Math.sqrt(1e6)), 785);
});

test('half a peek changes nobody’s chances', () => {
  const flags = peek(fresh(16), 5),
    turned = flip(flags, 5);
  for (let i = 0; i < 16; i++) near(chance(flags, i), chance(turned, i));
  near(average(mirror(turned)), average(turned));
});

test('lifting follows the flags', () => {
  const flags = peek(fresh(8), 2),
    won = Array.from({ length: 10000 }, (_, i) => lift(flags, (i + 0.5) / 10000)).filter((cup) => cup === 2).length;
  near(won / 10000, chance(flags, 2), 1e-3);
});

test('the saved file has every gate in it', () => {
  const list = gates(8, 5, 2),
    text = qasm({ qubits: 3, gates: list, shots: 1, seed: 1 });
  assert.equal(text.trim().split('\n').length, list.length + 3);
});

test('the committed page is current', () => {
  assert.equal(readFileSync(new URL('../cups/index.html', import.meta.url), 'utf8'), page());
});
