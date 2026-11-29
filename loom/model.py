"""Explicit authored workloads and finite resource bounds for the local study."""

import hashlib
import json
import math

FAMILIES = ["rotation-stack", "entangled", "inverse", "ghz"]


def canon(value):
    return json.dumps(
        value,
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
        allow_nan=False,
    )


def digest(value):
    return hashlib.sha256(canon(value).encode()).hexdigest()


def integer(value, low, high, name):
    if type(value) is not int or not low <= value <= high:
        raise ValueError(f"{name} must be an integer from {low} to {high}.")
    return value


def make_circuit(config):
    if not isinstance(config, dict) or set(config) != {
        "family",
        "qubits",
        "layers",
        "seed",
        "batch",
        "trials",
    }:
        raise ValueError("Provide family, qubits, layers, seed, batch and trials only.")
    family = config["family"]
    if family not in FAMILIES:
        raise ValueError("Unknown workload family.")
    n = integer(config["qubits"], 2, 16, "Qubits")
    layers = integer(config["layers"], 1, 8, "Layers")
    seed = integer(config["seed"], 1, 4294967295, "Seed")
    batch = integer(config["batch"], 1, 256, "Batch")
    trials = integer(config["trials"], 5, 31, "Trials")
    if family == "ghz" and layers != 1:
        raise ValueError("GHZ has exactly one preparation layer.")
    state = seed

    def angle():
        nonlocal state
        state ^= (state << 13) & 0xFFFFFFFF
        state ^= state >> 17
        state ^= (state << 5) & 0xFFFFFFFF
        state &= 0xFFFFFFFF
        return (state / 4294967296 * 2 - 1) * math.pi

    gates = []
    if family == "ghz":
        gates = [{"kind": "H", "target": 0}] + [
            {"kind": "CX", "target": q, "control": q - 1} for q in range(1, n)
        ]
    else:
        for _ in range(layers):
            for q in range(n):
                gates.extend(
                    {"kind": kind, "target": q, "angle": angle()}
                    for kind in ["RX", "RY", "RZ"]
                )
            if family in ["entangled", "inverse"]:
                gates.extend(
                    {"kind": "CX", "target": q + 1, "control": q} for q in range(n - 1)
                )
        if family == "inverse":
            gates += [
                {**g, **({"angle": -g["angle"]} if "angle" in g else {})}
                for g in reversed(gates)
            ]
    if len(gates) > 512:
        raise ValueError("This workload exceeds 512 gates; reduce layers or qubits.")
    if (1 << n) * len(gates) * batch * trials > 150_000_000:
        raise ValueError(
            "This study exceeds the work budget; reduce batch size, layers, qubits or trials."
        )
    return {"qubits": n, "gates": gates}


def wire_input(config, circuit):
    lines = [
        f"{circuit['qubits']} {len(circuit['gates'])} {config['batch']} {config['trials']}"
    ]
    lines += [
        f"{g['kind']} {g['target']} {g.get('control', -1)} {g.get('angle', 0):.17g}"
        for g in circuit["gates"]
    ]
    return "\n".join(lines) + "\n"
