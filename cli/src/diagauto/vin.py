from __future__ import annotations

import re


def parse_vin(data: bytes) -> str | None:
    if not data:
        return None
    payload = data
    if len(payload) >= 2 and payload[0] == 0x49 and payload[1] == 0x02:
        payload = payload[2:]
        if payload and payload[0] == 0x01:
            payload = payload[1:]
    text = "".join(chr(b) for b in payload if 32 <= b <= 126)
    vin = re.sub(r"[^A-HJ-NPR-Z0-9]", "", text.upper())
    if len(vin) >= 17:
        return vin[:17]
    return vin or None
