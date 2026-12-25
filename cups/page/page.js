const $ = (id) => document.getElementById(id),
  still = matchMedia("(prefers-reduced-motion:reduce)").matches,
  percent = (v) => `${v > 0.995 && v < 1 - 1e-9 ? "99" : Math.round(v * 100)}%`,
  many = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`,
  ACROSS = { 4: [4, 4], 8: [8, 4], 16: [8, 4], 64: [16, 8] };
let cups = 4,
  duck,
  flags,
  shown,
  peeks,
  mine,
  open,
  over,
  busy = false,
  line = null,
  scores = { you: [], machine: [] };

function deal() {
  duck = Math.floor(Math.random() * cups);
  flags = fresh(cups);
  shown = [...flags];
  peeks = 0;
  mine = 0;
  open = new Set();
  over = false;
  line = null;
  say(`The duck is under one of these ${cups}. Lift a cup yourself, or let the machine peek.`);
  draw();
}
const say = (text) => ($("say").textContent = text);

/* The counter: each cup with its flag standing on top. */
function draw() {
  const across = ACROSS[cups][innerWidth < 700 ? 1 : 0],
    rows = cups / across,
    wide = 1200 / across,
    size = Math.min(wide * 0.78, 150),
    reach = cups === 4 ? 170 : cups === 8 ? 150 : cups === 16 ? 120 : across === 8 ? 96 : 66,
    under = cups <= 16 ? (across === 4 && cups > 4 ? 44 : 32) : 6,
    cellHigh = reach * 1.75 + size * 0.98 + under,
    high = rows * cellHigh + 8,
    top = Math.max(0.5, ...shown.map(Math.abs)),
    scale = reach / Math.max(top, 1 / Math.sqrt(cups) + 0.2);
  let out = "";
  for (let i = 0; i < cups; i++) {
    const x = (i % across) * wide + wide / 2,
      zero = Math.floor(i / across) * cellHigh + reach + 4,
      base = zero + reach * 0.75 + size * 0.94,
      tall = shown[i] * scale,
      flagWide = Math.min(wide * 0.36, 74),
      flagHigh = Math.min(flagWide * 0.62, Math.max(8, Math.abs(tall) * 0.75)),
      up = tall >= 0 ? 1 : -1,
      lifted = open.has(i),
      canTop = base - size * 0.86 - (lifted ? size * 0.5 : 0),
      w1 = size * 0.32,
      w2 = size * 0.44,
      stripes = [-0.6, 0, 0.6].map((s) => `<path d="M${x + (s - 0.15) * w1} ${canTop}L${x + (s + 0.15) * w1} ${canTop}L${x + (s + 0.15) * w2} ${canTop + size * 0.84}L${x + (s - 0.15) * w2} ${canTop + size * 0.84}z" fill="#fff"/>`).join("");
    if (lifted && i === duck) out += duckling(x, base, size * 0.5);
    out += `<g class="cup" data-i="${i}" tabindex="${over ? -1 : 0}" role="button" aria-label="Cup ${i + 1}${lifted ? (i === duck ? ", the duck is here" : ", empty") : ""}">${lifted ? `<rect x="${x - w2}" y="${canTop}" width="${w2 * 2}" height="${size * 1.36}" fill="#0000"/>` : ""}<path class="can" d="M${x - w1} ${canTop}h${w1 * 2}L${x + w2} ${canTop + size * 0.84}H${x - w2}z" fill="#17131a"/>${stripes}<rect x="${x - w2 - 3}" y="${canTop + size * 0.76}" width="${w2 * 2 + 6}" height="${size * 0.1}" rx="${size * 0.04}" fill="#ffd819" stroke="#17131a" stroke-width="2"/></g>`;
    out += `<g pointer-events="none"><path d="M${x} ${zero}V${zero - tall}" stroke="#17131a" stroke-width="${cups > 16 ? 3 : 5}"/><path d="M${x} ${zero - tall}l${flagWide} ${(up * flagHigh) / 2}l${-flagWide} ${(up * flagHigh) / 2}z" fill="${tall >= 0 ? "#ff2e93" : "#17131a"}" stroke="#fff" stroke-width="${tall < 0 ? 3 : 0}"/><circle cx="${x}" cy="${zero}" r="${cups > 16 ? 3.5 : 6}" fill="#17131a"/></g>`;
    if (cups <= 16) out += `<text x="${x}" y="${base + under - 6}" text-anchor="middle" font-family="Text" font-weight="700" font-size="${across === 4 && cups > 4 ? 34 : 22}" fill="#17131a">${percent(shown[i] ** 2)}</text>`;
  }
  if (line !== null)
    for (let r = 0; r < rows; r++) {
      const y = r * cellHigh + reach + 4 - line * scale;
      out += `<path d="M0 ${y}H1200" stroke="#c9116a" stroke-width="4" stroke-dasharray="14 10"/>`;
    }
  $("stage").setAttribute("viewBox", `0 0 1200 ${high}`);
  $("stage").innerHTML = out;
  for (const g of $("stage").querySelectorAll(".cup")) {
    g.onclick = () => take(+g.dataset.i);
    g.onkeydown = (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), take(+g.dataset.i));
  }
  $("peek").disabled = $("lift").disabled = over || busy;
  $("lift").textContent = `Lift the cup it picks (${percent(chance(flags, duck))} chance)`;
  $("hundred").textContent = `Play 100 rounds with ${many(peeks, "peek")}`;
  wave();
  board();
}
function duckling(x, base, s) {
  return `<g transform="translate(${x} ${base - s * 0.46}) scale(${s / 100})"><ellipse cy="8" rx="46" ry="32" fill="#ffd819" stroke="#17131a" stroke-width="5"/><circle cx="28" cy="-30" r="23" fill="#ffd819" stroke="#17131a" stroke-width="5"/><path d="M48 -34l25 5-23 11z" fill="#ff7a1a" stroke="#17131a" stroke-width="4"/><circle cx="33" cy="-35" r="4.500" fill="#17131a"/><path d="M-28 4q18 20 40 2" fill="none" stroke="#17131a" stroke-width="5"/></g>`;
}

function slide(to, ms) {
  if (still) return (shown = [...to]), draw(), Promise.resolve();
  const from = [...shown];
  return new Promise((done) => {
    const began = performance.now();
    (function step(now) {
      const t = Math.min(1, (now - began) / ms),
        e = t * t * (3 - 2 * t);
      shown = from.map((v, i) => v + (to[i] - v) * e);
      draw();
      t < 1 ? requestAnimationFrame(step) : done();
    })(began);
  });
}
const wait = (ms) => new Promise((done) => setTimeout(done, still ? 0 : ms));
async function look() {
  if (busy || over) return;
  busy = true;
  const before = chance(flags, duck),
    turned = flip(flags, duck);
  say("The cup with the duck turns its flag upside down.");
  await slide(turned, 650);
  await wait(500);
  line = average(turned);
  say("Now every flag jumps across the average line.");
  draw();
  await wait(700);
  flags = mirror(turned);
  await slide(flags, 850);
  await wait(250);
  line = null;
  peeks++;
  busy = false;
  const now = chance(flags, duck);
  say(now > 1 - 1e-9 ? `${many(peeks, "peek")}, and it can’t miss.` : now > before ? `${many(peeks, "peek")}. It would pick the right cup ${percent(now)} of the time.` : `Too many! After ${many(peeks, "peek")} it’s down to ${percent(now)}.`);
  draw();
}
function finish(cup, who) {
  open.add(cup);
  if (cup === duck) {
    over = true;
    if (who === "you") scores.you.push(mine);
    say(who === "you" ? `You found it! It took you ${many(mine, "cup")}.` : `Quack! The machine found it after ${many(peeks, "peek")}.`);
  } else if (who === "machine") {
    over = true;
    open.add(duck);
    say(`Wrong cup. It had a ${percent(chance(flags, duck))} chance, and this was one of the other times.`);
  } else say(mine === cups - 1 ? "Nothing there. Well, there’s only one left." : "Nothing there. Try another.");
  if (who === "machine") scores.machine.push([peeks, cup === duck]);
  draw();
}
function take(cup) {
  if (busy || over || open.has(cup)) return;
  mine++;
  finish(cup, "you");
}
$("peek").onclick = look;
$("lift").onclick = () => finish(lift(flags, Math.random()), "machine");
$("hundred").onclick = () => {
  let won = 0;
  for (let i = 0; i < 100; i++) if (lift(flags, Math.random()) === duck) won++;
  hundred = [peeks, won, cups];
  board();
};
let hundred = null;
$("new").onclick = () => !busy && deal();
for (const n of SIZES) {
  const b = document.createElement("button");
  b.textContent = n;
  b.onclick = () => busy || ((cups = n), (scores = { you: [], machine: [] }), (hundred = null), sizes(), deal());
  $("sizes").append(b);
}
function sizes() {
  for (const b of $("sizes").querySelectorAll("button")) b.setAttribute("aria-pressed", +b.textContent === cups);
}

function board() {
  const you = scores.you;
  $("a").textContent = hundred ? `${hundred[1]} of 100` : scores.machine.length ? `${scores.machine.filter((s) => s[1]).length} of ${scores.machine.length}` : "–";
  $("aa").textContent = hundred ? `rounds won by the machine, taking ${many(hundred[0], "peek")} each` : "rounds won by the machine";
  $("b").textContent = you.length ? (you.reduce((x, y) => x + y, 0) / you.length).toFixed(1).replace(".0", "") : "–";
  $("bb").textContent = you.length ? `cups you lifted to find it${you.length > 1 ? ", on average" : ""}` : "cups you lifted to find it";
  const k = best(cups);
  $("fair").textContent = `With ${cups} cups, the machine does best with ${many(k, "peek")}. You’d usually have to lift about ${Math.round((cups + 1) / 2)}.`;
  const small = cups <= 8;
  $("qasm").hidden = !small;
  $("real").textContent = small ? "That’s a text file with every quantum gate in this game. Real quantum computers can run it." : "The 4 and 8 cup games can be saved for a real quantum computer.";
}
$("qasm").onclick = () => {
  const qubits = Math.log2(cups),
    k = Math.max(1, Math.min(best(cups), peeks || best(cups))),
    text = qasm({ qubits, gates: gates(cups, duck, k), shots: 1, seed: 1 }),
    a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([`// Find the duck: ${cups} cups, duck under cup ${duck + 1}, ${many(k, "peek")}\n${text}creg c[${qubits}];\nmeasure q -> c;\n`], { type: "text/plain" }));
  a.download = `find-the-duck-${cups}-cups.qasm`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};

function wave() {
  const canvas = $("wave"),
    dpr = Math.min(2, devicePixelRatio || 1),
    w = canvas.clientWidth,
    h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr)) (canvas.width = Math.round(w * dpr)), (canvas.height = Math.round(h * dpr));
  const pen = canvas.getContext("2d"),
    end = { 4: 8, 8: 10, 16: 14, 64: 26 }[cups],
    x = (k) => 48 + (k / end) * (w - 66),
    y = (v) => h - 34 - v * (h - 54);
  pen.setTransform(dpr, 0, 0, dpr, 0, 0);
  pen.clearRect(0, 0, w, h);
  pen.font = "600 15px Text";
  for (const v of [0, 0.5, 1]) {
    pen.fillStyle = "#ddd6e0";
    pen.fillRect(46, y(v), w - 58, 1.5);
    pen.fillStyle = "#17131a";
    pen.fillText(`${v * 100}%`, 2, y(v) + 5);
  }
  for (let k = 0; k <= end; k += end > 14 ? 4 : 2) pen.fillText(k, x(k) - 4, h - 10);
  for (const [color, read, size] of [["#17131a", (k) => ordinary(cups, k), 4], ["#ff2e93", (k) => after(cups, k), 6]]) {
    pen.strokeStyle = pen.fillStyle = color;
    pen.lineWidth = 2.5;
    pen.beginPath();
    for (let k = 0; k <= end; k++) pen.lineTo(x(k), y(read(k)));
    pen.stroke();
    for (let k = 0; k <= end; k++) pen.beginPath(), pen.arc(x(k), y(read(k)), size, 0, 7), pen.fill();
  }
  if (peeks <= end) {
    pen.strokeStyle = "#17131a";
    pen.lineWidth = 4;
    pen.beginPath();
    pen.arc(x(peeks), y(after(cups, peeks)), 11, 0, 7);
    pen.stroke();
  }
  const k = best(cups);
  canvas.setAttribute("aria-label", `The machine’s chance goes up to ${percent(after(cups, k))} after ${many(k, "peek")}, then falls and rises again.`);
  $("tip").textContent = `The best place to stop is after ${many(k, "peek")}, at ${percent(after(cups, k))}. Past that, every peek makes it worse for a while.`;
}
addEventListener("resize", draw);
sizes();
document.fonts.ready.then(deal);
