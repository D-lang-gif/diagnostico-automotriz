from __future__ import annotations

from typing import Callable


def _u16(data: bytes) -> int:
    return (data[0] << 8) | data[1]


PID_DEFS: dict[int, tuple[str, str, int, Callable[[bytes], float | str]]] = {
    0x04: ("Carga calculada del motor", "%", 1, lambda d: d[0] * 100 / 255),
    0x05: ("Temperatura del refrigerante", "°C", 1, lambda d: d[0] - 40),
    0x06: ("Ajuste de combustible a corto plazo B1", "%", 1, lambda d: (d[0] - 128) * 100 / 128),
    0x07: ("Ajuste de combustible a largo plazo B1", "%", 1, lambda d: (d[0] - 128) * 100 / 128),
    0x0B: ("Presión absoluta del múltiple (MAP)", "kPa", 1, lambda d: float(d[0])),
    0x0C: ("Régimen del motor", "rpm", 2, lambda d: _u16(d) / 4),
    0x0D: ("Velocidad del vehículo", "km/h", 1, lambda d: float(d[0])),
    0x0E: ("Avance de encendido", "°", 1, lambda d: d[0] / 2 - 64),
    0x0F: ("Temperatura del aire de admisión", "°C", 1, lambda d: d[0] - 40),
    0x10: ("Flujo de masa de aire (MAF)", "g/s", 2, lambda d: _u16(d) / 100),
    0x11: ("Posición del acelerador", "%", 1, lambda d: d[0] * 100 / 255),
    0x14: ("Sensor O2 B1S1 voltaje", "V", 2, lambda d: d[0] / 200),
    0x42: ("Voltaje del módulo de control", "V", 2, lambda d: _u16(d) / 1000),
}

DASHBOARD_PIDS = [0x0C, 0x0D, 0x05, 0x04, 0x10, 0x11, 0x06, 0x07, 0x14, 0x0F, 0x0B, 0x0E, 0x42]


def supported_from_mask(base_pid: int, mask: bytes) -> list[int]:
    if len(mask) < 4:
        return []
    value = int.from_bytes(mask[:4], "big")
    found = []
    for i in range(32):
        if value & (1 << (31 - i)):
            found.append(base_pid + i + 1)
    return found


def decode_pid(pid: int, data: bytes) -> dict:
    if pid not in PID_DEFS:
        return {"pid": pid, "name": f"PID {pid:02X}", "value": data.hex(" "), "unit": ""}
    name, unit, nbytes, fn = PID_DEFS[pid]
    if len(data) < nbytes:
        return {"pid": pid, "name": name, "value": None, "unit": unit}
    value = fn(data)
    if isinstance(value, float):
        value = round(value, 2)
    return {"pid": pid, "name": name, "value": value, "unit": unit}


def parse_pid_response(data: bytes, mode: int, pid: int) -> bytes | None:
    if len(data) < 2 or data[0] != mode or data[1] != pid:
        return None
    return data[2:]
