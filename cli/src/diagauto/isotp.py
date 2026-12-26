from __future__ import annotations


def parse_elm_line(line: str, headers: bool) -> tuple[int, bytes] | None:
    clean = "".join(ch for ch in line.upper() if ch in "0123456789ABCDEF")
    if len(clean) < 2:
        return None
    if headers:
        if len(clean) % 2 == 1 and len(clean) >= 3:
            can_id = int(clean[:3], 16)
            payload = bytes.fromhex(clean[3:] if len(clean[3:]) % 2 == 0 else clean[3:-1])
            return can_id, payload
        if len(clean) >= 8 and len(clean) % 2 == 0:
            can_id = int(clean[:8], 16)
            return can_id, bytes.fromhex(clean[8:])
    if len(clean) % 2:
        clean = clean[:-1]
    return 0, bytes.fromhex(clean)


def reassemble_isotp(frames: list[bytes]) -> bytes:
    if not frames:
        return b""
    first = frames[0]
    if not first:
        return b""
    pci_type = first[0] >> 4
    if pci_type == 0:
        length = first[0] & 0x0F
        return first[1 : 1 + length]
    if pci_type == 1:
        length = ((first[0] & 0x0F) << 8) | first[1]
        payload = bytearray(first[2:])
        for frame in frames[1:]:
            if frame and (frame[0] >> 4) == 2:
                payload.extend(frame[1:])
        return bytes(payload[:length])
    return first


def extract_obd_bytes(lines: list[str], headers: bool) -> bytes:
    frames: list[bytes] = []
    for line in lines:
        text = line.strip()
        if not text:
            continue
        upper = text.upper()
        if upper.startswith(("SEARCHING", "BUS INIT", "STOPPED", "NO DATA", "UNABLE", "ERROR", "OK", "?")):
            continue
        if ":" in text[:3]:
            text = text.split(":", 1)[1]
        parsed = parse_elm_line(text, headers)
        if parsed and parsed[1]:
            frames.append(parsed[1])
    if not frames:
        return b""
    looks = any((frame[0] >> 4) in (0, 1, 2) for frame in frames if frame)
    if headers and looks:
        return reassemble_isotp(frames)
    joined = b"".join(frames)
    if len(joined) >= 2 and joined[0] <= 0x40 and 0x41 <= joined[1] <= 0x4A:
        return joined[1:]
    return joined


class IsoTpSocket:
    """ISO-TP mínimo sobre un bus CAN tipo python-can."""

    def __init__(self, bus, tx_id: int = 0x7E0, rx_id: int = 0x7E8, timeout: float = 1.0):
        self.bus = bus
        self.tx_id = tx_id
        self.rx_id = rx_id
        self.timeout = timeout

    def request(self, payload: bytes) -> bytes:
        import can

        if len(payload) <= 7:
            frame = bytes([len(payload)]) + payload
            frame = frame + bytes(8 - len(frame))
            self.bus.send(can.Message(arbitration_id=self.tx_id, data=frame, is_extended_id=False))
        else:
            raise ValueError("ISO-TP de este CLI envía solicitudes de hasta 7 bytes")

        return self.receive()

    def receive(self) -> bytes:
        import can

        deadline_frames: list[bytes] = []
        expected = None
        while True:
            msg = self.bus.recv(self.timeout)
            if msg is None:
                break
            if msg.arbitration_id != self.rx_id:
                continue
            data = bytes(msg.data)
            pci = data[0] >> 4
            if pci == 0:
                return data[1 : 1 + (data[0] & 0x0F)]
            if pci == 1:
                expected = ((data[0] & 0x0F) << 8) | data[1]
                deadline_frames = [data]
                flow = bytes([0x30, 0x00, 0x00, 0, 0, 0, 0, 0])
                self.bus.send(can.Message(arbitration_id=self.tx_id, data=flow, is_extended_id=False))
                continue
            if pci == 2 and deadline_frames:
                deadline_frames.append(data)
                assembled = reassemble_isotp(deadline_frames)
                if expected is not None and len(assembled) >= expected:
                    return assembled
        if deadline_frames:
            return reassemble_isotp(deadline_frames)
        raise TimeoutError("Sin respuesta ISO-TP")
