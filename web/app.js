const $ = (id) => document.getElementById(id);
const labels = {
  'rotation-stack': 'Lots of small turns',
  entangled: 'Everything tangled together',
  inverse: 'There and back again',
  ghz: 'All or nothing',
};
const colors = ['#8a7f92', '#17131a', '#ff2e93'];
// The C++ program has its own names for the three.
const runners = [
  ['The copier', 'Makes a fresh copy of everything at every step'],
  ['The scribbler', 'Changes the numbers where they are'],
  ['The planner', 'Joins steps together first, then scribbles'],
];
const states = { running: 'Running', complete: 'Finished', cancelled: 'Stopped', failed: 'Didn’t finish', interrupted: 'Got cut off' };
let selected = null,
  basis = 0,
  epoch = 0,
  pending = null,
  points = [];
const esc = (v) =>
  String(v).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const number = (v, d = 3) => Number(v).toLocaleString('en-CA', { maximumFractionDigits: d });
const bits = (i, n) => i.toString(2).padStart(n, '0');
const probability = (s) => s[0] * s[0] + s[1] * s[1];
const notice = (text) => {
  $('notice').textContent = text;
  $('notice').hidden = !text;
};
async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'X-Loom-Client': 'local-review',
      ...options.headers,
    },
  });
  let data;
  try {
    data = await response.json();
  } catch {
    throw Error('The answer didn’t make sense. Try again.');
  }
  if (!response.ok) throw Error(data.error || `Request failed (${response.status})`);
  return data;
}
function open(id) {
  $(id).showModal();
}
document
  .querySelectorAll('[data-close]')
  .forEach((button) => button.addEventListener('click', () => $(button.dataset.close).close()));
$('new-open').onclick = () => open('options');
$('empty-start').onclick = () => open('options');
$('family').onchange = () => {
  const ghz = $('family').value === 'ghz';
  $('layers').disabled = ghz;
  if (ghz) $('layers').value = '1';
};
$('study-form').onsubmit = async (event) => {
  event.preventDefault();
  $('form-error').textContent = '';
  $('run').disabled = true;
  const config = {
    family: $('family').value,
    ...Object.fromEntries(
      ['qubits', 'layers', 'seed', 'batch', 'trials'].map((k) => [k, Number($(k).value)]),
    ),
  };
  const key = JSON.stringify(config);
  if (!pending || pending.key !== key) pending = { key, id: crypto.randomUUID() };
  try {
    const row = await api('/api/studies', {
      method: 'POST',
      body: JSON.stringify({ id: pending.id, config }),
    });
    pending = null;
    $('options').close();
    notice('');
    await show(row.id);
  } catch (error) {
    $('form-error').textContent = error.message;
  } finally {
    $('run').disabled = false;
  }
};
async function show(id) {
  const token = ++epoch;
  basis = 0;
  try {
    let row = await api(`/api/studies/${id}`);
    if (token !== epoch) return;
    selected = row;
    render();
    while (row.status === 'running') {
      await new Promise((resolve) => setTimeout(resolve, 350));
      if (token !== epoch) return;
      row = await api(`/api/studies/${id}`);
      if (token !== epoch) return;
      selected = row;
      if (row.status !== 'running') render();
    }
  } catch (error) {
    if (token === epoch) notice(error.message);
  }
}
function render() {
  const r = selected;
  if (!r) return;
  if (r.status !== 'complete') {
    $('study').innerHTML =
      `<div class="waiting"><div>${r.status === 'running' ? '<div class="orbit" aria-hidden="true"></div>' : ''}<p class="eyebrow">${esc(states[r.status] || r.status)}</p><h1>${esc(labels[r.config.family])}</h1><p class="quiet">${esc(r.error || 'All three are running the same program.')}</p>${r.status === 'running' ? '<button id="cancel-study">Stop</button>' : '<button id="retry-open">Start another</button>'}</div></div>`;
    if ($('cancel-study'))
      $('cancel-study').onclick = async () => {
        const token = epoch;
        try {
          await api(`/api/studies/${r.id}/cancel`, { method: 'POST', body: '{}' });
          if (token === epoch) await show(r.id);
        } catch (error) {
          if (token === epoch) notice(error.message);
        }
      };
    if ($('retry-open')) $('retry-open').onclick = () => open('options');
    return;
  }
  const report = r.report,
    state = report.state;
  const ranked = state
    .map((s, i) => ({ i, p: probability(s) }))
    .filter(({ p }) => p > 0)
    .sort((a, b) => b.p - a.p || a.i - b.i)
    .slice(0, 16);
  const maxp = ranked[0].p;
  const maxTime = Math.max(...report.kernels.flatMap((k) => k.samples_us)) * 1.1;
  $('study').innerHTML =
    `<div class="study-heading"><div><p class="eyebrow">${report.qubits} qubits, ${report.gates} steps</p><h1>${esc(labels[r.config.family])}</h1><p>${r.config.trials} laps each, ${r.config.batch} runs per lap</p></div><div class="actions"><button id="circuit-open">See the steps</button><a class="download" href="/api/studies/${r.id}/download" download>Download</a></div></div>
  <div class="workspace"><section class="phase-panel" aria-labelledby="phase-title"><div class="panel-head"><h2 id="phase-title">Where it ended up</h2><span>${number(state.length, 0)} possible answers</span></div><canvas id="phase" tabindex="0" aria-label="Every possible answer as a dot. The arrow keys move through them."></canvas><div class="phase-key"><span>Each dot is a possible answer. Bigger is likelier.</span><span class="phase-gradient" aria-label="Colour represents phase"></span></div><div id="amplitude" class="amplitude-detail" aria-live="polite"></div><p class="state-note">Answers that can’t happen aren’t drawn. Dots can sit on top of each other.</p></section>
  <section class="distribution" aria-labelledby="distribution-title"><h2 id="distribution-title">Likeliest answers</h2><p class="quiet">The top ${ranked.length} of ${number(state.length, 0)}</p><div class="basis-list">${ranked.map(({ i, p }) => `<button class="basis" data-basis="${i}" aria-pressed="${i === basis}" aria-label="Answer ${bits(i, report.qubits)}"><code title="${bits(i, report.qubits)}">|${bits(i, report.qubits)}⟩</code><svg class="bar" viewBox="0 0 100 3" preserveAspectRatio="none" aria-hidden="true"><rect width="100" height="3" fill="#ddd3e2"/><rect width="${Math.max(0, (p / maxp) * 100)}" height="3" fill="#ff2e93"/></svg><span>${number(p * 100, 4)}%</span></button>`).join('')}</div><form class="basis-search" id="basis-form"><input id="basis-index" type="number" min="0" max="${state.length - 1}" value="0" aria-label="Answer number" required><button>Show</button></form><p class="state-note">Each 0 or 1 is one qubit. The last one is qubit 0.</p></section></div>
  <section class="timing" aria-labelledby="timing-title"><div class="panel-head"><h2 id="timing-title">The race</h2><span>Each dot is one lap. Further left is faster.</span></div>${report.kernels.map((k, index) => `<div class="timing-grid"><div class="kernel-name">${runners[index][0]}<small>${runners[index][1]}. ${k.operations} steps.</small></div><svg class="timing-plot" viewBox="0 0 600 50" preserveAspectRatio="none" role="img" aria-label="${runners[index][0]}, usually ${number(k.median_us)} microseconds, from ${number(k.min_us)} to ${number(k.max_us)}"><line x1="0" x2="600" y1="25" y2="25" stroke="#ddd3e2"/>${k.samples_us.map((v, j) => `<circle cx="${(v / maxTime) * 600}" cy="${18 + (j % 3) * 7}" r="4.5" fill="${colors[index]}" opacity=".7"/>`).join('')}<line x1="${(k.median_us / maxTime) * 600}" x2="${(k.median_us / maxTime) * 600}" y1="7" y2="43" stroke="${colors[index]}" stroke-width="2"/></svg><div class="timing-value">${number(k.median_us)}<small>millionths of a second, usually</small></div></div>`).join('')}<div class="timing-axis"><span>0 µs</span><span>${number(maxTime)} µs</span></div><p class="timing-caption">The planner was ${number(report.kernels[0].median_us / report.kernels[2].median_us, 1)} times as fast as the copier. That’s on this computer, today. Planning time isn’t counted here, but you can see it under “See the steps”.</p></section>
  <section class="circuit-summary"><div><h3>Did they agree?</h3><p>Yes. The biggest difference between any two answers was ${Math.max(...report.kernels.map((k) => k.max_amplitude_error)).toExponential(1)}, which is just rounding. Holding every answer takes ${number(report.state_bytes / 1024, 1)} KB.</p></div><div class="actions"><button id="evidence-open">The proof</button><button id="csv-export">Save the answers</button></div></section>`;
  document
    .querySelectorAll('[data-basis]')
    .forEach((b) => (b.onclick = () => selectBasis(Number(b.dataset.basis))));
  $('basis-form').onsubmit = (e) => {
    e.preventDefault();
    selectBasis(Number($('basis-index').value));
  };
  $('phase').onkeydown = (e) => {
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
      e.preventDefault();
      selectBasis(
        e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? state.length - 1
            : (basis + (e.key === 'ArrowRight' ? 1 : -1) + state.length) % state.length,
      );
    }
  };
  $('phase').onclick = (e) => {
    const box = e.currentTarget.getBoundingClientRect(),
      x = e.clientX - box.left,
      y = e.clientY - box.top;
    let best = null,
      dist = Infinity;
    for (const p of points) {
      const d = (p.x - x) ** 2 + (p.y - y) ** 2;
      if (d < dist) {
        dist = d;
        best = p.i;
      }
    }
    if (best !== null && dist < 900) selectBasis(best);
  };
  $('circuit-open').onclick = () => circuitDetails();
  $('evidence-open').onclick = () => evidenceDetails();
  $('csv-export').onclick = () => exportCSV();
  selectBasis(0);
  document.fonts.ready.then(() => {
    if (selected?.id === r.id) draw();
  });
}
function selectBasis(index) {
  const report = selected?.report;
  if (!report || !Number.isInteger(index) || index < 0 || index >= report.state.length) return;
  basis = index;
  const [re, im] = report.state[index],
    p = probability([re, im]);
  $('amplitude').innerHTML =
    `<strong>|${bits(index, report.qubits)}⟩</strong><span>${number(re, 6)} ${im < 0 ? '−' : '+'} ${number(Math.abs(im), 6)}i</span><span>${number(p * 100, 6)}%</span>`;
  $('basis-index').value = String(index);
  document
    .querySelectorAll('[data-basis]')
    .forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.basis) === index)));
  draw();
}
function draw() {
  const canvas = $('phase'),
    report = selected?.report;
  if (!canvas || !report) return;
  const rect = canvas.getBoundingClientRect(),
    dpr = Math.min(devicePixelRatio || 1, 2),
    w = rect.width,
    h = rect.height;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const cx = w / 2,
    cy = h / 2,
    r = Math.min(w, h) * 0.39;
  const scale =
    report.state.reduce((maximum, s) => Math.max(maximum, Math.hypot(s[0], s[1])), 0) * 1.12;
  const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, r * 1.3);
  glow.addColorStop(0, '#17131a');
  glow.addColorStop(1, '#17131a');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#4a4050';
  ctx.lineWidth = 1;
  for (const f of [0.25, 0.5, 0.75, 1]) {
    ctx.beginPath();
    ctx.arc(cx, cy, r * f, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.strokeStyle = '#8a7f92';
  ctx.beginPath();
  ctx.moveTo(cx - r, cy);
  ctx.lineTo(cx + r, cy);
  ctx.moveTo(cx, cy - r);
  ctx.lineTo(cx, cy + r);
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = '600 15px Text';
  ctx.textAlign = 'center';
  ctx.fillText(`+${number(scale, 4)}i`, cx, cy - r - 13);
  ctx.fillText(`−${number(scale, 4)}i`, cx, cy + r + 22);
  ctx.textAlign = w < 450 ? 'right' : 'left';
  ctx.fillText(number(scale, 4), cx + r + (w < 450 ? -4 : 8), cy + (w < 450 ? -10 : 5));
  ctx.textAlign = w < 450 ? 'left' : 'right';
  ctx.fillText('−' + number(scale, 4), cx - r + (w < 450 ? 4 : -8), cy + (w < 450 ? -10 : 5));
  points = [];
  report.state.forEach(([re, im], i) => {
    const p = re * re + im * im,
      x = cx + (re / scale) * r,
      y = cy - (im / scale) * r;
    points.push({ x, y, i });
    if (p < 1e-20 && i !== basis) return;
    ctx.fillStyle = `hsla(${((Math.atan2(im, re) / Math.PI) * 180 + 360) % 360},65%,75%,.7)`;
    ctx.beginPath();
    ctx.arc(x, y, Math.max(2, Math.min(9, Math.sqrt(p) * 22)), 0, Math.PI * 2);
    ctx.fill();
  });
  const point = points[basis];
  ctx.strokeStyle = '#ffd819';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(point.x, point.y);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(point.x, point.y, 12, 0, Math.PI * 2);
  ctx.stroke();
}
new ResizeObserver(() => draw()).observe($('study'));
function details(title, html) {
  $('details-title').textContent = title;
  $('details-content').innerHTML = html;
  open('details');
}
function circuitDetails() {
  const r = selected.report;
  details(
    'The steps',
    `<p>When two steps in a row turn the same qubit, the planner multiplies them into one. It never changes the order.</p><p>${r.gates} steps become ${r.fusion_spans.length}. Planning took ${number(r.fusion_compile_us)} millionths of a second.</p><div class="table-wrap"><table><thead><tr><th>Step</th><th>Made from</th><th>Qubit</th><th>What it does</th></tr></thead><tbody>${r.fusion_spans
      .map(
        ([a, b], i) =>
          `<tr><td>${i + 1}</td><td>${a + 1}${a === b ? '' : '–' + (b + 1)}</td><td>q${r.circuit.gates[a].target}</td><td>${esc(
            r.circuit.gates
              .slice(a, b + 1)
              .map((g) => g.kind + (g.control === undefined ? '' : ` q${g.control}→q${g.target}`))
              .join(', '),
          )}</td></tr>`,
      )
      .join(
        '',
      )}</tbody></table></div><details><summary>The whole program (JSON)</summary><pre>${esc(JSON.stringify(r.circuit, null, 2))}</pre></details>`,
  );
}
function evidenceDetails() {
  const r = selected.report;
  details(
    'The proof',
    `<p>Finished ${esc(new Date(selected.finished_at).toLocaleString())}. This result’s fingerprint:</p><pre>${esc(selected.report_sha256)}</pre><h3>Compiler</h3><pre>${esc(r.build.compiler)}</pre><h3>How close the answers were</h3><div class="table-wrap"><table><tr><th>Who</th><th>Biggest difference</th><th>Adds up to</th><th>Match</th></tr>${r.kernels.map((k) => `<tr><td>${esc(k.name)}</td><td>${k.max_amplitude_error.toExponential(3)}</td><td>${k.norm.toPrecision(12)}</td><td>${k.fidelity.toPrecision(12)}</td></tr>`).join('')}</table></div><details><summary>Every other fingerprint and setting</summary><pre>${esc(JSON.stringify({ config_sha256: r.config_sha256, circuit_sha256: r.circuit_sha256, source_sha256: r.source_sha256, binary_sha256: r.build.binary_sha256, flags: r.build.flags, host: r.host, timing: r.timing_contract }, null, 2))}</pre></details>`,
  );
}
$('method-open').onclick = () =>
  details(
    'How the timing works',
    `<p>One C++ program runs the same steps three ways. First it checks that all three give the same answers, down to rounding. If they don’t, there’s no race.</p><p>They take turns going first, so nobody gets a warmer computer. Each lap includes setting up the memory. It doesn’t include reading the program or planning.</p><p>This is a normal computer pretending to be a quantum one. It says which way of pretending is faster, and nothing about real quantum computers.</p>`,
  );
function exportCSV() {
  const r = selected.report,
    text =
      'basis,index,real,imaginary,probability\n' +
      r.state
        .map(([re, im], i) => `${bits(i, r.qubits)},${i},${re},${im},${re * re + im * im}`)
        .join('\n') +
      '\n';
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' })),
    a = document.createElement('a');
  a.href = url;
  a.download = 'qubit-amplitudes.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
$('history-open').onclick = async () => {
  try {
    const rows = await api('/api/studies');
    $('history-list').innerHTML = rows.length
      ? rows
          .map(
            (r) =>
              `<button class="history-item" data-study="${esc(r.id)}"><strong>${esc(labels[r.config.family])}, ${r.config.qubits} qubits</strong><span>${esc(states[r.status] || r.status)}, ${esc(new Date(r.created_at).toLocaleString())}</span></button>`,
          )
          .join('')
      : '<p>None yet.</p>';
    document.querySelectorAll('[data-study]').forEach(
      (b) =>
        (b.onclick = () => {
          $('history').close();
          notice('');
          show(b.dataset.study);
        }),
    );
    open('history');
  } catch (error) {
    notice(error.message);
  }
};
try {
  const health = await api('/api/health');
  $('build-label').textContent = 'C++ program ready';
  const rows = await api('/api/studies');
  if (rows.length) await show(rows[0].id);
} catch (error) {
  notice(error.message);
  $('build-label').textContent = 'The C++ program isn’t built yet';
}
