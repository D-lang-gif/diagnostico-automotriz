from __future__ import annotations

import time

from .dtc import encode_dtc


class SimulatorLink:
    """Adaptador ELM327 de laboratorio. No representa un vehículo real."""

    label = "SIMULADOR"

    def __init__(self):
        self.rx = bytearray()
        self.headers = True
        self.echo = True
        self.stored = ["P0300", "P0171"]
        self.pending = ["P0420"]
        self.permanent = ["P0300"]
        self.started = time.time()

    def write(self, data: bytes) -> None:
        cmd = data.decode("ascii", errors="ignore").replace("\r", "").strip().upper()
        body = self._handle(cmd)
        out = ""
        if self.echo:
            out += cmd + "\r"
        out += body.replace("\n", "\r")
        if body:
            out += "\r"
        out += ">"
        self.rx.extend(out.encode("ascii"))

    def read(self, size: int = 256) -> bytes:
        if not self.rx:
            time.sleep(0.01)
            return b""
        chunk = bytes(self.rx[:size])
        del self.rx[:size]
        return chunk

    def close(self) -> None:
        self.rx.clear()

    def _handle(self, cmd: str) -> str:
        if cmd in {"ATZ", "ATWS"}:
            self.echo = True
            self.headers = False
            return "ELM327 v1.5 SIM"
        if cmd == "ATE0":
            self.echo = False
            return "OK"
        if cmd in {"ATL0", "ATS0", "ATSP0", "ATD"}:
            return "OK"
        if cmd == "ATH1":
            self.headers = True
            return "OK"
        if cmd == "ATH0":
            self.headers = False
            return "OK"
        if cmd == "ATDPN":
            return "A6"
        if cmd == "ATDP":
            return "AUTO, ISO 15765-4 (CAN 11/500)"
        if cmd == "ATRV":
            return "12.4V"
        if cmd.startswith("01") and len(cmd) == 4:
            return self._mode01(int(cmd[2:], 16))
        if cmd.startswith("02") and len(cmd) >= 4:
            return self._mode02(int(cmd[2:4], 16))
        if cmd == "03":
            return self._dtcs(0x43, self.stored)
        if cmd == "07":
            return self._dtcs(0x47, self.pending)
        if cmd == "0A":
            return self._dtcs(0x4A, self.permanent)
        if cmd == "04":
            self.stored = []
            self.pending = []
            return self._frame([0x44])
        if cmd == "0902":
            return self._vin()
        return "?"

    def _mode01(self, pid: int) -> str:
        masks = {0x00: [0xBE, 0x3F, 0xB8, 0x13], 0x20: [0x80, 0x01, 0x80, 0x01], 0x40: [0x44, 0x00, 0x00, 0x00]}
        if pid in masks:
            return self._frame([0x41, pid, *masks[pid]])
        if pid == 0x01:
            return self._frame([0x41, 0x01, 0x82, 0x07, 0xE1, 0x00])
        if pid == 0x04:
            return self._frame([0x41, 0x04, 40])
        if pid == 0x05:
            return self._frame([0x41, 0x05, 130])
        if pid == 0x06:
            return self._frame([0x41, 0x06, 128])
        if pid == 0x07:
            return self._frame([0x41, 0x07, 130])
        if pid == 0x0B:
            return self._frame([0x41, 0x0B, 35])
        if pid == 0x0C:
            raw = 820 * 4
            return self._frame([0x41, 0x0C, (raw >> 8) & 0xFF, raw & 0xFF])
        if pid == 0x0D:
            return self._frame([0x41, 0x0D, 0])
        if pid == 0x0E:
            return self._frame([0x41, 0x0E, 152])
        if pid == 0x0F:
            return self._frame([0x41, 0x0F, 68])
        if pid == 0x10:
            return self._frame([0x41, 0x10, 0x01, 0x40])
        if pid == 0x11:
            return self._frame([0x41, 0x11, 38])
        if pid == 0x14:
            return self._frame([0x41, 0x14, 120, 128])
        if pid == 0x42:
            return self._frame([0x41, 0x42, 0x30, 0x70])
        return "NO DATA"

    def _mode02(self, pid: int) -> str:
        if pid == 0x02:
            a, b = encode_dtc("P0300")
            return self._frame([0x42, 0x02, 0x00, a, b])
        if pid == 0x0C:
            return self._frame([0x42, 0x0C, 0x00, 0x0C, 0x80])
        return "NO DATA"

    def _dtcs(self, mode: int, codes: list[str]) -> str:
        payload = [mode, len(codes)]
        for code in codes:
            payload.extend(encode_dtc(code))
        return self._frame(payload)

    def _vin(self) -> str:
        vin = b"S1MRMV00LAB000001"
        payload = bytes([0x49, 0x02, 0x01]) + vin
        lines = []
        first = bytes([0x10, len(payload)]) + payload[:6]
        lines.append(self._format(first))
        rest = payload[6:]
        seq = 1
        while rest:
            chunk = rest[:7]
            rest = rest[7:]
            lines.append(self._format(bytes([0x20 | seq]) + chunk))
            seq += 1
        return "\n".join(lines)

    def _frame(self, payload: list[int]) -> str:
        data = bytes([len(payload), *payload])
        return self._format(data)

    def _format(self, data: bytes) -> str:
        padded = data + bytes(max(0, 8 - len(data)))
        hexdata = padded.hex().upper()
        if self.headers:
            return "7E8" + hexdata
        return hexdata[2:]
