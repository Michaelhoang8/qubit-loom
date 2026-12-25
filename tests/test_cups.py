"""The cup game again, this time on the C++ program."""

import json
import subprocess
import unittest

from loom.engine import ROOT

ASK = "import {gates} from './cups/cups.js'; console.log(JSON.stringify([[4,1],[8,2]].flatMap(([n,k]) => Array.from({length:n}, (_, d) => [n, d, gates(n,d,k)]))))"


class Cups(unittest.TestCase):
    def test_the_native_program_finds_the_duck(self):
        built = json.loads((ROOT / ".runtime/build.json").read_text())
        self.assertTrue(built["source_sha256"])
        program = next(p for p in sorted((ROOT / ".runtime").rglob("*")) if p.is_file() and p.stem.startswith("loom") and p.suffix in ("", ".exe"))
        games = json.loads(subprocess.run(["node", "--input-type=module", "-e", ASK], cwd=ROOT, capture_output=True, text=True, check=True).stdout)
        self.assertEqual(len(games), 12)
        for cups, duck, gates in games:
            lines = [f"{cups.bit_length() - 1} {len(gates)} 1 5"] + [f"{g['kind']} {g['target']} {g.get('control', -1)} {g.get('angle', 0)!r}" for g in gates]
            out = json.loads(subprocess.run([program], input="\n".join(lines) + "\n", capture_output=True, text=True, check=True).stdout)
            chances = [re * re + im * im for re, im in out["state"]]
            self.assertAlmostEqual(sum(chances), 1, places=12)
            self.assertAlmostEqual(chances[duck], 1 if cups == 4 else 0.9453125, places=12)


if __name__ == "__main__":
    unittest.main()
