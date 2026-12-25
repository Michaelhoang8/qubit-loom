// One duck, a lot of cups, and a machine that looks under all of them at once.
// Every cup has a flag. The taller the flag, the likelier that cup gets lifted, whichever way it points.

export const SIZES = [4, 8, 16, 64];

/** Before any peeks, every flag is the same height. Chances are heights squared, and they add up to one. */
export const fresh = (cups) => Array(cups).fill(1 / Math.sqrt(cups));

/** First half of a peek: the cup with the duck flips its flag. Nobody is told which one it was. */
export const flip = (flags, duck) => flags.map((f, i) => (i === duck ? -f : f));

export const average = (flags) => flags.reduce((a, b) => a + b, 0) / flags.length;

/** Second half: every flag jumps to the other side of the average. */
export function mirror(flags) {
  const mid = average(flags);
  return flags.map((f) => 2 * mid - f);
}
export const peek = (flags, duck) => mirror(flip(flags, duck));
export const chance = (flags, cup) => flags[cup] ** 2;

/** The machine's chance of lifting the right cup after so many peeks. */
export function after(cups, peeks) {
  let flags = fresh(cups);
  for (let i = 0; i < peeks; i++) flags = peek(flags, 0);
  return chance(flags, 0);
}
/** How many peeks to take: the first top of the wave. */
export function best(cups) {
  let k = 0;
  while (after(cups, k + 1) > after(cups, k)) k++;
  return k;
}
/** Someone who opens cups one at a time, then guesses once more. */
export const ordinary = (cups, looks) => Math.min(1, (looks + 1) / cups);

/** Lift one cup. `random` is between 0 and 1. */
export function lift(flags, random) {
  let left = random;
  for (let i = 0; i < flags.length; i++) if ((left -= chance(flags, i)) < 0) return i;
  return flags.length - 1;
}

const one = (kind, target) => ({ kind, target }),
  two = (kind, control, target) => ({ kind, control, target });
/** Flip the flag of the very last cup, using gates a quantum computer has. */
function last(qubits) {
  if (qubits === 2) return [two("CZ", 0, 1)];
  // Three at once isn't a gate most machines have, so it's built from pairs. Seven T gates turn back into one.
  const back = (q) => ({ kind: "RZ", target: q, angle: -Math.PI / 4 });
  return [two("CX", 1, 2), back(2), two("CX", 0, 2), one("T", 2), two("CX", 1, 2), back(2), two("CX", 0, 2), one("T", 1), one("T", 2), two("CX", 0, 1), one("T", 0), back(1), two("CX", 0, 1)];
}
/** The whole game as gates, for 4 or 8 cups. The duck's number, in ones and zeros, says where the X gates go. */
export function gates(cups, duck, peeks) {
  const qubits = Math.log2(cups),
    all = Array.from({ length: qubits }, (_, q) => q),
    each = (kind) => all.map((q) => one(kind, q)),
    aim = all.filter((q) => !((duck >> q) & 1)).map((q) => one("X", q));
  if (qubits !== 2 && qubits !== 3) throw Error("Only for 4 or 8 cups.");
  return [...each("H"), ...Array.from({ length: peeks }, () => [...aim, ...last(qubits), ...aim, ...each("H"), ...each("X"), ...last(qubits), ...each("X"), ...each("H")]).flat()];
}
