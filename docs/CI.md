# Retained hosted execution

[Run 46323234123](https://github.com/Michaelhoang8/qubit-loom/actions/runs/46323234123) completed successfully on 29 November 2026 at commit **c49e190a22b11831fe2eee4fe55e25e7838c01b2**. All four jobs passed: three native verification jobs across Linux/Windows and Node 22/24, plus the Ubuntu 24.04 browser job. [Run and artifact identities](../evidence/ci/run.json) retain exact job URLs, times, artifact ID and downloaded-file hashes.

The actual browser workflow executes a native eight-qubit entangled study, selects basis 255, opens fusion details, downloads JSON, executes an eight-qubit GHZ study, checks both 50% endpoints, and checks the mobile viewport for horizontal overflow. The [result](../evidence/ci/result.json) reports no page errors. This is a real automated hosted browser session, not manual development footage or a simulated interface.

The [downloaded entangled study](../evidence/ci/study.json) was independently replayed through the retained JavaScript engine: **256 complex amplitudes** and **27 measured trial samples** agree; maximum amplitude difference is **1.54 × 10⁻¹⁶** after upward rounding. [Exact oracle result](../evidence/ci/study-oracle.json). A separate [read-only artifact check](../evidence/ci/storage-check.json) matches that download against the downloaded CI database, validates both reports' current source hashes, and directly checks all GHZ amplitudes against the analytic formula. These CI timings are measurements on that runner and are not compared with workstation timings.

[Original WebM](recordings/hosted-browser.webm) · [MP4](recordings/hosted-browser.mp4) · [Recording provenance](recordings/manifest.json)

The recording is **4.28 seconds at 800 × 562**, automatically fitted by Playwright from its 1280 × 900 starting viewport; the test later changes to 390 × 844. The original WebM bytes remain unchanged. MP4 conversion changes the codec/container only, with no retiming, invented frames, or compositing.

<details>
<summary>Original hosted browser screenshots</summary>

![Eight-qubit entangled study from hosted CI](../evidence/ci/study.png)
![Eight-qubit GHZ mobile study from hosted CI](../evidence/ci/mobile.png)

</details>

The earlier browser run timed out on an exact implicit-label lookup for the workload select. The test now waits for the actual settings dialog, selects its identified control, asserts GHZ selection, and checks the disabled Layers field. The application and native engine were unchanged by that selector correction. Local interaction remains browser-only; the retained recording came from hosted CI.
