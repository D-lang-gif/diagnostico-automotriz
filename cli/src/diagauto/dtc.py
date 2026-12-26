from __future__ import annotations

import json
from importlib.resources import files

LETTERS = "PCBU"


def _table() -> dict[str, str]:
    raw = files("diagauto.data").joinpath("dtc-genericos-es.json").read_text(encoding="utf-8")
    return json.loads(raw)


DESCRIPTIONS = _table()


def decode_dtc_bytes(a: int, b: int) -> str | None:
    if a == 0 and b == 0:
        return None
    letter = LETTERS[(a >> 6) & 0x03]
    d1 = (a >> 4) & 0x03
    return f"{letter}{d1}{(a & 0x0F):X}{(b >> 4) & 0x0F:X}{b & 0x0F:X}"


def encode_dtc(code: str) -> tuple[int, int]:
    code = code.upper()
    if len(code) != 5 or code[0] not in LETTERS:
        raise ValueError(f"Código DTC inválido: {code}")
    idx = LETTERS.index(code[0])
    d1 = int(code[1])
    rest = int(code[2:], 16)
    a = (idx << 6) | (d1 << 4) | ((rest >> 8) & 0x0F)
    return a, rest & 0xFF


def describe_dtc(code: str) -> str:
    known = DESCRIPTIONS.get(code.upper())
    if known:
        return known
    family = {"P": "tren motriz", "C": "chasis", "B": "carrocería", "U": "red"}.get(code[:1].upper(), "desconocido")
    if len(code) > 1 and code[1] in "02":
        return f"Código genérico SAE J2012 de {family} sin descripción en la tabla local"
    return f"Código de fabricante ({family}); la descripción depende del OEM"


def parse_dtc_payload(data: bytes, mode_response: int) -> list[str]:
    if not data:
        return []
    body = data[1:] if data[0] == mode_response else data
    if not body:
        return []
    pairs = body
    if len(body) >= 1 and len(body) == 1 + body[0] * 2:
        pairs = body[1:]
    codes: list[str] = []
    for i in range(0, len(pairs) - 1, 2):
        code = decode_dtc_bytes(pairs[i], pairs[i + 1])
        if code:
            codes.append(code)
    return codes
