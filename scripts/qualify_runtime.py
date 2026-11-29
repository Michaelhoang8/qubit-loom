"""Retain actual benchmark receipts and owned-process failure/restart evidence."""

import gzip
import hashlib
import json
import sqlite3
import subprocess
import sys
import tempfile
import time
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from loom.engine import Engine  # noqa: E402 — direct script entry point
from loom.model import canon  # noqa: E402

BASE = dict(family="entangled", qubits=8, layers=4, seed=20261129, batch=4, trials=9)
LONG = dict(BASE, qubits=16, layers=4, batch=1, trials=9)


def wait(engine, identity):
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        row = engine.get(identity)
        if row["status"] != "running":
            engine.thread.join(4)
            return row
        time.sleep(0.01)
    raise RuntimeError("Study deadline exceeded")


def worker(engine):
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        with engine.lock:
            if engine.process is not None:
                return engine.process
        time.sleep(0.001)
    raise RuntimeError("Owned process did not start")


def main():
    output = ROOT / "evidence/runtime"
    output.mkdir(parents=True, exist_ok=True)
    records = []
    drills = []
    with tempfile.TemporaryDirectory(prefix="qubit-qualification-") as temp:
        engine = Engine(Path(temp) / "benchmark.sqlite3")
        try:
            for n in [4, 8, 12]:
                for family in ["rotation-stack", "entangled", "inverse", "ghz"]:
                    config = dict(
                        BASE,
                        qubits=n,
                        family=family,
                        layers=1 if family == "ghz" else 4,
                    )
                    identity = str(uuid.uuid4())
                    engine.start(identity, config)
                    row = wait(engine, identity)
                    assert row["status"] == "complete", row
                    raw = canon(row).encode()
                    name = f"{family}-{n}.json.gz"
                    (output / name).write_bytes(gzip.compress(raw, mtime=0))
                    records.append(
                        {
                            "path": "evidence/runtime/" + name,
                            "sha256": hashlib.sha256(
                                (output / name).read_bytes()
                            ).hexdigest(),
                            "report_sha256": row["report_sha256"],
                            "config": config,
                            "kernel_medians_us": {
                                k["name"]: k["median_us"]
                                for k in row["report"]["kernels"]
                            },
                            "fusion_passes": len(row["report"]["fusion_spans"]),
                            "original_gates": row["report"]["gates"],
                        }
                    )
            identity = str(uuid.uuid4())
            engine.start(identity, LONG)
            process = worker(engine)
            process.kill()
            row = wait(engine, identity)
            assert row["status"] == "failed" and row["report"] is None
            drills.append(
                {
                    "kind": "native_process_kill",
                    "pid": process.pid,
                    "row": row,
                    "child_returncode": process.returncode,
                }
            )
            identity = str(uuid.uuid4())
            engine.start(identity, LONG)
            process = worker(engine)
            engine.cancel(identity)
            row = wait(engine, identity)
            assert (
                row["status"] == "cancelled"
                and row["report"] is None
                and process.poll() is not None
            )
            drills.append(
                {
                    "kind": "cancel_active_native",
                    "pid": process.pid,
                    "row": row,
                    "child_returncode": process.returncode,
                }
            )
        finally:
            engine.close()
        # Abruptly terminate only this freshly spawned service, retaining its SQLite row.
        database = Path(temp) / "abrupt.sqlite3"
        identity = str(uuid.uuid4())
        code = """import sys,time,json
from loom.engine import Engine  # noqa: E402 — direct script entry point
e=Engine(sys.argv[1]);e.start(sys.argv[2],json.loads(sys.argv[3]))
while e.process is None:time.sleep(.001)
print(e.process.pid,flush=True)
e.thread.join()
"""
        child = subprocess.Popen(
            [sys.executable, "-c", code, str(database), identity, canon(LONG)],
            cwd=ROOT,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        native_pid = int(child.stdout.readline().strip())
        child.kill()
        _, stderr = child.communicate(timeout=5)
        db = sqlite3.connect(database)
        before = db.execute(
            "SELECT status FROM studies WHERE id=?", (identity,)
        ).fetchone()[0]
        db.close()
        assert before == "running", before
        restored = Engine(database)
        try:
            row = restored.get(identity)
            assert row["status"] == "interrupted" and row["report"] is None
            assert restored.start(identity, LONG) == row
            fresh = str(uuid.uuid4())
            restored.start(fresh, BASE)
            recovered = wait(restored, fresh)
            assert recovered["status"] == "complete"
            drills.append(
                {
                    "kind": "service_process_kill_and_restart",
                    "service_pid": child.pid,
                    "bounded_native_pid": native_pid,
                    "before_restart": before,
                    "row": row,
                    "new_study_status": recovered["status"],
                    "stderr": stderr,
                    "scope": "The native child is resource-bounded and may finish after an abrupt parent kill; its uncommitted result is never recovered or published. Graceful cancellation kills and reaps the owned child.",
                }
            )
        finally:
            restored.close()
    report = {
        "schema": 1,
        "checked_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "benchmark_studies": records,
        "process_drills": drills,
        "scope": "Authored circuits and local CPU timings on a shared workstation. These are actual executions, not quantum hardware measurements.",
    }
    (ROOT / "evidence/runtime-qualification.json").write_text(
        json.dumps(report, indent=2) + "\n", encoding="utf-8", newline="\n"
    )
    print(
        json.dumps(
            {
                "benchmark_studies": len(records),
                "actual_process_drills": len(drills),
                "result": "passed",
            }
        )
    )


if __name__ == "__main__":
    main()
