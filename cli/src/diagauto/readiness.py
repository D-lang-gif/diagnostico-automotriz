from __future__ import annotations

COMPRESSION = [
    (0, "Catalizador NMHC"),
    (1, "Catalizador NOx / SCR"),
    (3, "Presión de sobrealimentación"),
    (5, "Sensor de gases de escape"),
    (6, "Filtro de partículas"),
    (7, "EGR / VVT"),
]

SPARK = [
    (0, "Catalizador"),
    (1, "Catalizador calentado"),
    (2, "Sistema evaporativo"),
    (3, "Aire secundario"),
    (4, "Refrigerante del A/C"),
    (5, "Sensor de oxígeno"),
    (6, "Calentador del sensor de oxígeno"),
    (7, "EGR / VVT"),
]


def decode_readiness(data: bytes) -> dict | None:
    if len(data) < 4:
        return None
    a, b, c, d = data[0], data[1], data[2], data[3]
    monitors = []
    for bit, name in ((0, "Falla de encendido"), (1, "Sistema de combustible"), (2, "Componentes integrales")):
        available = bool(b & (1 << bit))
        incomplete = bool(b & (1 << (bit + 4)))
        monitors.append({"name": name, "available": available, "complete": available and not incomplete})
    layout = COMPRESSION if (b & 0x08) else SPARK
    for bit, name in layout:
        available = bool(c & (1 << bit))
        incomplete = bool(d & (1 << bit))
        monitors.append({"name": name, "available": available, "complete": available and not incomplete})
    return {
        "mil": bool(a & 0x80),
        "dtc_count": a & 0x7F,
        "ignition": "compresion" if (b & 0x08) else "chispa",
        "monitors": monitors,
    }
