from __future__ import annotations

import time
from dataclasses import dataclass, field

from .isotp import extract_obd_bytes


class Elm327Error(RuntimeError):
    pass


@dataclass
class AuditEntry:
    ts: float
    direction: str
    text: str


class SerialLink:
    def __init__(self, port: str, baudrate: int = 38400, timeout: float = 1.0):
        import serial

        self.ser = serial.Serial(port=port, baudrate=baudrate, timeout=timeout)

    def write(self, data: bytes) -> None:
        self.ser.write(data)
        self.ser.flush()

    def read(self, size: int = 256) -> bytes:
        return self.ser.read(size)

    def close(self) -> None:
        self.ser.close()


class Elm327:
    def __init__(self, link):
        self.link = link
        self.headers = True
        self.audit: list[AuditEntry] = []
        self.protocol = ""
        self.protocol_number = ""

    def close(self) -> None:
        self.link.close()

    def initialize(self) -> dict:
        steps = []
        sequence = [
            ("ATZ", 3.0),
            ("ATE0", 2.0),
            ("ATL0", 2.0),
            ("ATS0", 2.0),
            ("ATH1", 2.0),
            ("ATSP0", 2.0),
            ("0100", 12.0),
            ("ATDPN", 2.0),
            ("ATDP", 2.0),
        ]
        for cmd, timeout in sequence:
            try:
                if cmd == "ATZ":
                    detail = self.command(cmd, timeout)
                    time.sleep(0.4)
                else:
                    detail = self.command(cmd, timeout)
                if cmd == "0100" and any(tok in detail.upper() for tok in ("NO DATA", "UNABLE", "CAN ERROR")):
                    raise Elm327Error(detail)
                if cmd == "ATDPN":
                    self.protocol_number = detail.replace(" ", "")
                if cmd == "ATDP":
                    self.protocol = detail
                steps.append({"name": cmd, "ok": True, "detail": detail})
            except Exception as exc:  # noqa: BLE001 - se reporta el paso que falló
                steps.append({"name": cmd, "ok": False, "detail": str(exc)})
                break
        return {"steps": steps, "protocol": self.protocol, "protocol_number": self.protocol_number}

    def command(self, cmd: str, timeout: float = 4.0) -> str:
        self._log("TX", cmd)
        self.link.write((cmd + "\r").encode("ascii"))
        raw = self._read_until_prompt(timeout)
        text = raw.decode("ascii", errors="replace").replace("\r", "\n")
        self._log("RX", " | ".join(part.strip() for part in text.splitlines() if part.strip()))
        return self._normalize(cmd, text)

    def obd(self, cmd: str, timeout: float = 5.0) -> bytes:
        text = self.command(cmd, timeout)
        if any(tok in text.upper() for tok in ("NO DATA", "UNABLE TO CONNECT", "CAN ERROR", "BUS INIT: ERROR")):
            raise Elm327Error(f"Sin respuesta OBD para {cmd}: {text}")
        lines = [line.strip() for line in text.splitlines() if line.strip()]
        return extract_obd_bytes(lines, self.headers)

    def voltage(self) -> str:
        return self.command("ATRV")

    def _read_until_prompt(self, timeout: float) -> bytes:
        deadline = time.time() + timeout
        buf = bytearray()
        while time.time() < deadline:
            chunk = self.link.read(256)
            if chunk:
                buf.extend(chunk)
                if b">" in buf:
                    return bytes(buf[: buf.rfind(b">")])
            else:
                time.sleep(0.02)
        raise Elm327Error("Tiempo de espera agotado esperando el prompt '>'")

    def _normalize(self, cmd: str, text: str) -> str:
        lines = [line.strip() for line in text.splitlines() if line.strip() and line.strip() != ">"]
        if lines and lines[0].replace(" ", "").upper() == cmd.replace(" ", "").upper():
            lines = lines[1:]
        if any(line == "?" for line in lines):
            raise Elm327Error(f"Comando no reconocido: {cmd}")
        return "\n".join(lines)

    def _log(self, direction: str, text: str) -> None:
        self.audit.append(AuditEntry(time.time(), direction, text))
