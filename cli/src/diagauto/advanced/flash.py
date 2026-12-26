from __future__ import annotations

from .safety import SafetyError, assert_flash_safe


class FlashError(RuntimeError):
    pass


class UdsFlashSession:
    """Máquina de estados UDS 0x34/0x36/0x37. No incluye datos de calibración."""

    def __init__(self, uds, provider):
        self.uds = uds
        self.provider = provider
        self.state = "idle"
        self.block = 1
        self.audit: list[str] = []

    def run(self, image: bytes, *, engine_off: bool, voltage: float | None, maintainer: bool, authorized: bool, confirmed: bool) -> None:
        assert_flash_safe(
            engine_off=engine_off,
            voltage=voltage,
            maintainer=maintainer,
            authorized=authorized,
            confirmed=confirmed,
        )
        if not image:
            raise FlashError("No hay archivo de calibración. El usuario debe aportar el archivo OEM.")
        self._log("inicio de reprogramación")
        self.uds.session(0x02)
        self.state = "programming"
        self._unlock()
        max_block = self._request_download(len(image))
        self.state = "transfer"
        offset = 0
        payload_size = max(1, max_block - 2)
        while offset < len(image):
            chunk = image[offset : offset + payload_size]
            self._transfer(chunk)
            offset += len(chunk)
        self._exit()
        self.state = "done"
        self._log("reprogramación terminada")

    def _unlock(self) -> None:
        seed_resp = self.uds.request(bytes([0x27, 0x01]))
        if len(seed_resp) < 3 or seed_resp[0] != 0x67:
            raise FlashError("La ECU no entregó semilla de SecurityAccess")
        seed = seed_resp[2:]
        if seed and all(b == 0 for b in seed):
            self._log("SecurityAccess ya abierto")
            return
        key = self.provider.compute_key(seed, 0x01)
        reply = self.uds.request(bytes([0x27, 0x02]) + key)
        if not reply or reply[0] != 0x67:
            raise FlashError("SecurityAccess rechazado")
        self.state = "unlocked"

    def _request_download(self, size: int) -> int:
        # addressAndLengthFormat 0x44: 4 bytes de dirección y 4 de tamaño. Dirección 0: el archivo OEM define el mapa real.
        payload = bytes([0x34, 0x00, 0x44, 0, 0, 0, 0]) + size.to_bytes(4, "big")
        response = self.uds.request(payload)
        if not response or response[0] != 0x74:
            raise FlashError("RequestDownload rechazado")
        length_bytes = (response[1] >> 4) & 0x0F
        if length_bytes == 0 or len(response) < 2 + length_bytes:
            return 0x80
        return int.from_bytes(response[2 : 2 + length_bytes], "big")

    def _transfer(self, chunk: bytes) -> None:
        response = self.uds.request(bytes([0x36, self.block & 0xFF]) + chunk)
        if not response or response[0] != 0x76:
            raise FlashError(f"TransferData falló en el bloque {self.block}")
        self.block = (self.block + 1) & 0xFF
        if self.block == 0:
            self.block = 1

    def _exit(self) -> None:
        response = self.uds.request(bytes([0x37]))
        if not response or response[0] != 0x77:
            raise FlashError("RequestTransferExit rechazado")

    def _log(self, text: str) -> None:
        self.audit.append(text)


def refuse_bundled_calibration() -> None:
    raise SafetyError("Esta herramienta no incluye calibraciones. Usa el archivo OEM del usuario.")
