const $ = (id) => document.getElementById(id);
const labels = {
  'rotation-stack': 'Rotation stacks',
  entangled: 'Entangled layers',
  inverse: 'Circuit and its inverse',
  ghz: 'GHZ preparation',
};
const colors = ['#aaa0bb', '#b1a1f4', '#d8f693'];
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
    throw Error('The server did not return a readable response. Retry the same request.');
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
      `<div class="waiting"><div>${r.status === 'running' ? '<div class="orbit" aria-hidden="true"></div>' : ''}<p class="eyebrow">${esc(r.status)}</p><h1>${esc(labels[r.config.family])}</h1><p class="quiet">${esc(r.error || 'Executing three native kernels with the same circuit.')}</p>${r.status === 'running' ? '<button id="cancel-study">Cancel study</button>' : '<button id="retry-open">Configure another study</button>'}</div></div>`;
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
    `<div class="study-heading"><div><p class="eyebrow">${report.qubits} QUBITS · ${report.gates} GATES · STUDY COMPLETE</p><h1>${esc(labels[r.config.family])}</h1><p>Seed ${r.config.seed} · ${r.config.trials} trials per kernel · ${r.config.batch} executions per trial</p></div><div class="actions"><button id="circuit-open">Circuit & fusion</button><a class="download" href="/api/studies/${r.id}/download" download>Download study</a></div></div>
  <div class="workspace"><section class="phase-panel" aria-labelledby="phase-title"><div class="panel-head"><h2 id="phase-title">Complex amplitudes</h2><span>${number(state.length, 0)} basis states</span></div><canvas id="phase" tabindex="0" aria-label="Complex amplitude plane. Arrow keys move through basis states; use the basis selector for exact selection."></canvas><div class="phase-key"><span>Real × imaginary · point size indicates probability</span><span class="phase-gradient" aria-label="Colour represents phase"></span></div><div id="amplitude" class="amplitude-detail" aria-live="polite"></div><p class="state-note">Points below 10⁻²⁰ probability are hidden unless selected. Coincident values overlap; point sizes are bounded. The axis scale adapts to the state.</p></section>
  <section class="distribution" aria-labelledby="distribution-title"><h2 id="distribution-title">Highest probabilities</h2><p class="quiet">${ranked.length} of ${number(state.length, 0)} basis states · exact simulated state</p><div class="basis-list">${ranked.map(({ i, p }) => `<button class="basis" data-basis="${i}" aria-pressed="${i === basis}" aria-label="Select basis ${bits(i, report.qubits)}"><code title="${bits(i, report.qubits)}">|${bits(i, report.qubits)}⟩</code><svg class="bar" viewBox="0 0 100 3" preserveAspectRatio="none" aria-hidden="true"><rect width="100" height="3" fill="#30293d"/><rect width="${Math.max(0, (p / maxp) * 100)}" height="3" fill="#b1a1f4"/></svg><span>${number(p * 100, 4)}%</span></button>`).join('')}</div><form class="basis-search" id="basis-form"><input id="basis-index" type="number" min="0" max="${state.length - 1}" value="0" aria-label="Basis index" required><button>Select</button></form><p class="state-note">Basis labels read q${report.qubits - 1} … q0; q0 is the least significant bit.</p></section></div>
  <section class="timing" aria-labelledby="timing-title"><div class="panel-head"><h2 id="timing-title">Execution time</h2><span>Each point is one trial mean · lower is faster</span></div>${report.kernels.map((k, index) => `<div class="timing-grid"><div class="kernel-name">${esc(k.name)}<small>${k.operations} gate passes</small></div><svg class="timing-plot" viewBox="0 0 600 50" preserveAspectRatio="none" role="img" aria-label="${esc(k.name)}, median ${number(k.median_us)} microseconds, range ${number(k.min_us)} to ${number(k.max_us)}"><line x1="0" x2="600" y1="25" y2="25" stroke="#383042"/>${k.samples_us.map((v, j) => `<circle cx="${(v / maxTime) * 600}" cy="${18 + (j % 3) * 7}" r="3.5" fill="${colors[index]}" opacity=".7"/>`).join('')}<line x1="${(k.median_us / maxTime) * 600}" x2="${(k.median_us / maxTime) * 600}" y1="7" y2="43" stroke="${colors[index]}" stroke-width="2"/></svg><div class="timing-value">${number(k.median_us)}<small>µs · median</small></div></div>`).join('')}<div class="timing-axis"><span>0 µs</span><span>${number(maxTime)} µs</span></div><p class="timing-caption">${number(report.kernels[0].median_us / report.kernels[2].median_us, 2)}× copy-reference / fused median ratio in this study. Allocation and zeroing are included. Matrix preparation is excluded; fusion preparation is reported separately. Other host activity can affect these measurements.</p></section>
  <section class="circuit-summary"><div><h3>Agreement before timing</h3><p>Maximum amplitude error ${Math.max(...report.kernels.map((k) => k.max_amplitude_error)).toExponential(2)} · state storage ${number(report.state_bytes / 1024, 1)} KiB per vector</p></div><div class="actions"><button id="evidence-open">Build & evidence</button><button id="csv-export">Export amplitudes</button></div></section>`;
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
  glow.addColorStop(0, '#2a2038');
  glow.addColorStop(1, '#11101a');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#40334e';
  ctx.lineWidth = 1;
  for (const f of [0.25, 0.5, 0.75, 1]) {
    ctx.beginPath();
    ctx.arc(cx, cy, r * f, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.strokeStyle = '#665775';
  ctx.beginPath();
  ctx.moveTo(cx - r, cy);
  ctx.lineTo(cx + r, cy);
  ctx.moveTo(cx, cy - r);
  ctx.lineTo(cx, cy + r);
  ctx.stroke();
  ctx.fillStyle = '#bbb0c8';
  ctx.font = '13px Hanken';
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
  ctx.strokeStyle = '#d8f693';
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
    'Circuit & fusion',
    `<p>Adjacent single-qubit operations on the same wire are multiplied in execution order. Controlled gates and wire changes end a fusion span. Gates are never reordered.</p><p>${r.gates} original gates become ${r.fusion_spans.length} passes. Fusion preparation: ${number(r.fusion_compile_us)} µs.</p><div class="table-wrap"><table><thead><tr><th>Pass</th><th>Original gates</th><th>Target</th><th>Operations</th></tr></thead><tbody>${r.fusion_spans
      .map(
        ([a, b], i) =>
          `<tr><td>${i + 1}</td><td>${a + 1}${a === b ? '' : '–' + (b + 1)}</td><td>q${r.circuit.gates[a].target}</td><td>${esc(
            r.circuit.gates
              .slice(a, b + 1)
              .map((g) => g.kind + (g.control === undefined ? '' : ` q${g.control}→q${g.target}`))
              .join(' · '),
          )}</td></tr>`,
      )
      .join(
        '',
      )}</tbody></table></div><details><summary>Exact circuit JSON</summary><pre>${esc(JSON.stringify(r.circuit, null, 2))}</pre></details>`,
  );
}
function evidenceDetails() {
  const r = selected.report;
  details(
    'Build & evidence',
    `<p>Completed ${esc(new Date(selected.finished_at).toLocaleString())}. Report SHA-256:</p><pre>${esc(selected.report_sha256)}</pre><h3>Compiler</h3><pre>${esc(r.build.compiler)}</pre><h3>Agreement</h3><div class="table-wrap"><table><tr><th>Kernel</th><th>Max error</th><th>Squared norm</th><th>Fidelity</th></tr>${r.kernels.map((k) => `<tr><td>${esc(k.name)}</td><td>${k.max_amplitude_error.toExponential(3)}</td><td>${k.norm.toPrecision(12)}</td><td>${k.fidelity.toPrecision(12)}</td></tr>`).join('')}</table></div><details><summary>Source, circuit and timing identities</summary><pre>${esc(JSON.stringify({ config_sha256: r.config_sha256, circuit_sha256: r.circuit_sha256, source_sha256: r.source_sha256, binary_sha256: r.build.binary_sha256, flags: r.build.flags, host: r.host, timing: r.timing_contract }, null, 2))}</pre></details>`,
  );
}
$('method-open').onclick = () =>
  details(
    'Timing & correctness',
    `<p>The C++ program executes the same unitary circuit through three paths: a copy-based reference, a contiguous in-place kernel, and adjacent same-wire gate fusion.</p><p>It checks all complex amplitudes before measuring. Each plotted point averages the configured execution batch, including allocation and zeroing. Trial order rotates between the three kernels. Compilation, matrix construction, fusion preparation and HTTP storage are outside the plotted timings.</p><p>Workloads are authored, deterministic simulation inputs. There are no quantum-hardware observations or speedup guarantees. Timing variation includes operating-system scheduling and other activity on this computer.</p><p>The unchanged original JavaScript simulator provides an independent implementation for qualification. Its circuit editor remains available in the Circuit laboratory.</p>`,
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
              `<button class="history-item" data-study="${esc(r.id)}"><strong>${esc(labels[r.config.family])} · ${r.config.qubits} qubits</strong><span>${esc(r.status)} · ${esc(new Date(r.created_at).toLocaleString())}</span></button>`,
          )
          .join('')
      : '<p>No saved studies yet.</p>';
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
  $('build-label').textContent = 'Build ' + health.build.source_sha256.slice(0, 12);
  const rows = await api('/api/studies');
  if (rows.length) await show(rows[0].id);
} catch (error) {
  notice(error.message);
  $('build-label').textContent = 'Native build unavailable';
}
