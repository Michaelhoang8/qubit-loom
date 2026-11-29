"""Compile the bounded C++17 kernel and record its exact source/binary identity."""

import argparse
import hashlib
import json
import os
import platform
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--cxx",
        default=os.environ.get("CXX")
        or shutil.which("clang++")
        or shutil.which("g++")
        or "c++",
    )
    args = parser.parse_args()
    output = ROOT / ".runtime" / ("loom.exe" if os.name == "nt" else "loom")
    output.parent.mkdir(exist_ok=True)
    flags = ["-std=c++17", "-O3", "-ffp-contract=off", "-Wall", "-Wextra", "-Werror"]
    command = [args.cxx, *flags, str(ROOT / "cpp/loom.cpp"), "-o", str(output)]
    if os.name == "nt":
        command.append("-static")
    subprocess.run(command, check=True)
    manifest = {
        "schema": 1,
        "compiler": subprocess.check_output([args.cxx, "--version"], text=True).strip(),
        "flags": flags + (["-static"] if os.name == "nt" else []),
        "platform": platform.platform(),
        "source_sha256": hashlib.sha256(
            (ROOT / "cpp/loom.cpp").read_bytes().replace(b"\r\n", b"\n")
        ).hexdigest(),
        "binary_sha256": hashlib.sha256(output.read_bytes()).hexdigest(),
    }
    (ROOT / ".runtime/build.json").write_text(
        json.dumps(manifest, indent=2) + "\n", encoding="utf-8", newline="\n"
    )
    print(json.dumps(manifest))


if __name__ == "__main__":
    main()
