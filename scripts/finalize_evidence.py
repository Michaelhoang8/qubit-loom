"""Verify browser exports and inventory source/media without changing captured bytes."""

import hashlib
import json
import re
import sqlite3
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]


def entry(path):
    raw = path.read_bytes()
    return {
        "file": path.relative_to(ROOT).as_posix(),
        "bytes": len(raw),
        "sha256": hashlib.sha256(raw).hexdigest(),
    }


def save(path, value):
    path.write_text(json.dumps(value, indent=2) + "\n", encoding="utf-8", newline="\n")


def main():
    shots = []
    meanings = {
        "study": "Actual eight-qubit entangled circuit; selected basis235 and measured three-kernel timing distribution.",
        "timings": "Actual nine-trial timing distributions, shared scale and numerical agreement.",
        "circuit": "124 exact operations compiled into60 ordered fusion passes.",
        "evidence": "Exact compiler identity, report hash and full-state agreement.",
        "settings": "Actual workload controls before executing the reviewed study.",
        "ghz": "Actual16-qubit GHZ result:65,536 complex amplitudes, two nonzero probabilities.",
        "mobile": "Entangled study at390x844 CSS viewport; document375px wide, no horizontal overflow.",
        "legacy": "Actual preserved one-qubit complex-phase simulation, with 4096 seeded samples and Bloch projection.",
    }
    for path in sorted((ROOT / "docs/screenshots").glob("*.jpg")):
        value = entry(path)
        with Image.open(path) as image:
            assert image.format == "JPEG"
            value["dimensions"] = [image.width, image.height]
            image.verify()
        value.update(
            description=meanings[path.stem],
            requested_viewport=[390, 844] if path.stem == "mobile" else [1280, 720],
            captured_at_utc=datetime.fromtimestamp(
                path.stat().st_mtime, timezone.utc
            ).isoformat(),
        )
        shots.append(value)
    assert len(shots) == 8
    save(
        ROOT / "docs/screenshots/manifest.json",
        {
            "schema": 1,
            "method": "Original actual in-app-browser JPEG captures; no generated or composited app views. Full-page and viewport dimensions retained separately.",
            "fonts": ["Oxanium", "Hanken Grotesk"],
            "theme": "Dark violet with lime selection",
            "screenshots": shots,
        },
    )
    database = ROOT / ".runtime/review.sqlite3"
    checks = []
    if database.exists():
        db = sqlite3.connect(f"file:{database.as_posix()}?mode=ro", uri=True)
        db.row_factory = sqlite3.Row
        try:
            for filename in ["browser-study.json", "browser-ghz.json"]:
                exported = json.loads(
                    (ROOT / "evidence" / filename).read_text(encoding="utf-8")
                )
                stored = dict(
                    db.execute(
                        "SELECT * FROM studies WHERE id=?", (exported["id"],)
                    ).fetchone()
                )
                report = stored["report"]
                assert (
                    hashlib.sha256(report.encode()).hexdigest()
                    == exported["report_sha256"]
                )
                stored["report"] = json.loads(report)
                stored["config"] = json.loads(stored["config"])
                assert stored == exported
                for source, digest in exported["report"]["source_sha256"].items():
                    assert (
                        hashlib.sha256(
                            (ROOT / source).read_bytes().replace(b"\r\n", b"\n")
                        ).hexdigest()
                        == digest
                    )
                checks.append(
                    {
                        "study_id": exported["id"],
                        "status": exported["status"],
                        "report_sha256": exported["report_sha256"],
                        "exact_sqlite_and_source_match": True,
                    }
                )
        finally:
            db.close()
        save(
            ROOT / "evidence/browser-storage-verification.json",
            {
                "schema": 1,
                "method": "Independent read-only SQLite query and stdlib hashes; application modules are not imported.",
                "checks": checks,
            },
        )
    # Both tracked and new non-ignored artifacts; runtime/private databases are excluded by Git.
    names = subprocess.check_output(
        ["git", "ls-files", "--cached", "--others", "--exclude-standard"],
        cwd=ROOT,
        text=True,
    ).splitlines()
    names = sorted(set(names) - {"evidence/inventory.json"})
    for name in names:
        if name.endswith(".md"):
            text = (ROOT / name).read_text(encoding="utf-8")
            for target in re.findall(r"\]\(([^\s)]+)\)", text):
                if "://" in target or target.startswith("#"):
                    continue
                assert ((ROOT / name).parent / target.split("#")[0]).exists(), (
                    name,
                    target,
                )
    save(
        ROOT / "evidence/inventory.json",
        {"schema": 1, "files": [entry(ROOT / name) for name in names]},
    )
    print(
        json.dumps(
            {
                "inventoried_files": len(names),
                "actual_screenshots": len(shots),
                "browser_exports_verified": len(checks),
            }
        )
    )


if __name__ == "__main__":
    main()
