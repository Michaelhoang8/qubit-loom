# Qubit Loom

A C++17 statevector performance workbench with a Python service and an interactive amplitude view. Run the same circuit through copy-based, in-place and fused kernels, inspect every timing sample, and retain the circuit, compiler, source hashes and numerical agreement in an immutable study.

![Native circuit study](docs/screenshots/study.jpg)

## Run

Requires Python 3.11+, Node 22+ for verification, and a C++17 GCC or Clang toolchain. No API key, database server or quantum processor is required.

```sh
python scripts/build_native.py --cxx g++
python -m loom.server --port 8913
```

Open **http://127.0.0.1:8913** and choose **New study**. All workloads are explicitly authored, seeded circuits. Ordinary use is offline.

On Windows, use LLVM-MinGW or a compatible GCC toolchain. The optional fetch script downloads a pinned official LLVM-MinGW archive and checks its SHA-256 before extraction:

```text
python scripts/fetch_windows_toolchain.py
python scripts/build_native.py --cxx .runtime/toolchain/llvm-mingw-20261117-ucrt-x86_64/bin/clang++.exe
python -m loom.server --port 8913
```

An existing compiler can be supplied through `--cxx` instead. The archive is about 191 MB; generated tools and binaries stay in ignored `.runtime/`. To keep a separate study history, pass `--database .runtime/another-study.sqlite3`.

## Workflow

- Choose rotation stacks, entangled layers, a circuit followed by its inverse, or GHZ preparation. Inspect the exact generated gate sequence and contiguous fusion spans.
- Run three actual native execution paths. The native process compares every complex amplitude before collecting timings; failed agreement produces no completed benchmark.
- Select a basis state directly, from its probability row, or with keyboard controls on the amplitude plane. Every amplitude is available numerically. The plot hides probabilities below 10⁻²⁰ unless selected; identical coordinates overlap and point sizes are bounded.
- Read individual trial means, medians and ranges. Fusion preparation is reported separately. Download the full study JSON or amplitude CSV.
- Reopen immutable studies, cancel an owned process, and retain interrupted/failed runs without publishing partial timing results.
- Use the preserved **Circuit laboratory** at `/legacy/` for manual gates, Bloch projections, gate-by-gate inspection, seeded sampling and OpenQASM export.

## Measurement contract

| Path | Execution behavior |
| --- | --- |
| Copy reference | Copies the full state before each gate and updates paired amplitudes from the previous state. |
| In-place | Updates amplitude pairs directly, using contiguous block traversal for single-qubit operations. |
| Fused | Multiplies adjacent single-qubit matrices on the same wire, then applies each resulting matrix once. Controlled gates and wire changes end a span; operations are never reordered. |

Each timing sample averages the configured execution batch. Timed work includes allocation/zeroing, gate execution, moving the resulting vector and consuming a scalar through a volatile sink. Request parsing, matrix construction, fusion compilation, correctness checks and Python/HTTP/SQLite are excluded. Trial order rotates between the three paths. One untimed correctness execution of each path precedes measurements.

The ratio shown in the app compares medians **within that study on that machine**. The workstation is shared; CPU frequency, scheduling and other processes can affect results. `state_bytes` reports one complex-double vector, not process RSS or peak memory. Fusion can help repeated rotations and offer little benefit for a GHZ circuit.

The UI supports 2–16 qubits, at most 512 gates and a 150-million state-entry × gate × batch × trial work budget. The native process also validates its own input. This is ideal pure-state CPU simulation: no noise, mid-circuit measurement, GPU execution, hardware fidelity measurement, quantum advantage or production performance claim.

## Correctness and recovery evidence

- [Independent JavaScript oracle](evidence/native-oracle.json): **339 circuits, 85,140 complex amplitudes**, all 12 gate types, control/target bit orders, mixed seeded circuits, 16-qubit GHZ and a 512-gate inverse circuit. Maximum reference-state difference was **1.37 × 10⁻¹⁵**; 11 malformed/boundary native inputs were rejected.
- [Independent dense-matrix peer check](evidence/peer-dense-oracle.json): 12 additional three-qubit circuits and 96 amplitudes, maximum difference **4.52 × 10⁻¹⁶**, with exact inputs and vectors retained. A [replay against the final formatted build](evidence/peer-oracle-replay.json) passes the same vectors.
- [Runtime qualification](evidence/runtime-qualification.json): 12 actual benchmark studies and three real process drills—native process kill, active cancellation, and abrupt service death followed by restart. Compressed full receipts retain every state and timing sample.
- **21 Python tests** cover actual HTTP execution/downloads, immutable history, request ownership, idempotency, database ownership, source changes, malformed input, body deadlines and legacy serving. The original **13 JavaScript tests** remain intact.
- [Peer review](evidence/independent-review.json) distinguishes executed numerical checks from source review. The [CI workflow](.github/workflows/test.yml) compiles native code on Linux/Windows and runs a separate real browser workflow.

```sh
node --test
python -m unittest discover -s tests -v
node scripts/verify_native.mjs
python scripts/qualify_runtime.py
```

An OS file lock prevents two services from owning the same database. Completed, failed, cancelled and interrupted records cannot be updated or deleted through the store. Exact request-ID retries return their original row; changed settings under the same ID are rejected. Native source/binary changes require a rebuild or restart. Graceful cancellation kills and reaps the owned child. After an abrupt parent kill, the bounded native child may finish independently; its uncommitted output is never adopted. Restart marks the old study interrupted, and a new study uses a new ID.

The [actual browser session](evidence/browser-session.json) produced two retained native downloads: [entangled study proof](evidence/browser-oracle.json) and [16-qubit GHZ proof](evidence/browser-ghz-oracle.json). Together they reconcile 65,792 complex amplitudes and 54 measured trial samples; the amplitude CSV has 256 checked rows. A separate [read-only SQLite check](evidence/browser-storage-verification.json) verifies exact stored receipts and current source identities. [Capture hashes and dimensions](docs/screenshots/manifest.json) cover all eight running-app screenshots.

Hosted [CI run 46323234123](https://github.com/Michaelhoang8/qubit-loom/actions/runs/46323234123) passed all four jobs at commit `c49e190a22b11831fe2eee4fe55e25e7838c01b2`, including the actual Ubuntu browser workflow. Its **4.28-second automated recording** is retained as [MP4](docs/recordings/hosted-browser.mp4) and [original WebM](docs/recordings/hosted-browser.webm). This records test-driven app interaction, not human development. [CI validation](docs/CI.md) links the exact results, original screenshots, downloaded study, independent numerical check, and recording hashes.

## Interface and role fit

The dark violet workspace uses locally bundled **Oxanium and Hanken Grotesk**, with lime selection and a phase-colored complex-plane plot. Timing distributions, the exact circuit and source identities come from the running program. [Font sources and OFL licenses](web/fonts/sources.json) are retained locally.

The implementation maps to Xanadu's **Quantum Software Developer – Performance**, Toronto, posted 14 August 2026 and verified through the employer's careers page on 29 November 2026: C++/Python, runtime and resource measurement, numerical correctness, benchmarking and CI. [Job-source record](docs/job-source.json). This independent portfolio project does not imply employment, hardware access or equivalent professional experience.

[Original circuit-laboratory model and export documentation](docs/circuit-laboratory.md) describes the retained JavaScript engine. Qubit 0 is the least significant bit. All gate angles are radians; rotations use exp(−i θ Pauli / 2). The native implementation uses the same convention and does not renormalize states to conceal drift.

<details>
<summary>Actual running workflow screenshots</summary>

![Trial distributions](docs/screenshots/timings.jpg)
![Circuit and fusion spans](docs/screenshots/circuit.jpg)
![Compiler and agreement](docs/screenshots/evidence.jpg)
![Workload configuration](docs/screenshots/settings.jpg)
![GHZ amplitudes](docs/screenshots/ghz.jpg)
![Mobile study](docs/screenshots/mobile.jpg)
![Retained circuit laboratory](docs/screenshots/legacy.jpg)

</details>
