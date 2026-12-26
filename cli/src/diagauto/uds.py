from __future__ import annotations

from .isotp import IsoTpSocket

NRC = {
    0x10: "rechazo general",
    0x11: "servicio no soportado",
    0x12: "subfunción no soportada",
    0x13: "longitud incorrecta",
    0x22: "condiciones no correctas",
    0x31: "solicitud fuera de rango",
    0x33: "seguridad denegada",
    0x78: "respuesta pendiente",
}


class UdsError(RuntimeError):
    pass


class UdsClient:
    def __init__(self, isotp: IsoTpSocket):
        self.isotp = isotp

    def request(self, payload: bytes) -> bytes:
        response = self.isotp.request(payload)
        pending = 0
        while response and response[0] == 0x7F and len(response) > 2 and response[2] == 0x78 and pending < 8:
            response = self.isotp.receive()
            pending += 1
        if response and response[0] == 0x7F:
            sid = response[1] if len(response) > 1 else 0
            nrc = response[2] if len(response) > 2 else 0
            raise UdsError(f"NRC 0x{nrc:02X} ({NRC.get(nrc, 'desconocido')}) al servicio 0x{sid:02X}")
        return response

    def session(self, kind: int = 0x01) -> bytes:
        response = self.request(bytes([0x10, kind]))
        if not response or response[0] != 0x50:
            raise UdsError("Respuesta inesperada a DiagnosticSessionControl")
        return response

    def read_data_by_id(self, did: int) -> bytes:
        response = self.request(bytes([0x22, (did >> 8) & 0xFF, did & 0xFF]))
        if len(response) < 3 or response[0] != 0x62:
            raise UdsError("Respuesta inesperada a ReadDataByIdentifier")
        return response[3:]

    def read_dtc(self, status_mask: int = 0xFF) -> bytes:
        response = self.request(bytes([0x19, 0x02, status_mask]))
        if not response or response[0] != 0x59:
            raise UdsError("Respuesta inesperada a ReadDTCInformation")
        return response

    def clear_dtc(self, group: int = 0xFFFFFF) -> bytes:
        response = self.request(bytes([0x14, (group >> 16) & 0xFF, (group >> 8) & 0xFF, group & 0xFF]))
        if not response or response[0] != 0x54:
            raise UdsError("Respuesta inesperada a ClearDiagnosticInformation")
        return response

    def security_seed(self, level: int = 0x01) -> bytes:
        response = self.request(bytes([0x27, level]))
        if len(response) < 2 or response[0] != 0x67:
            raise UdsError("Respuesta inesperada a SecurityAccess seed")
        return response[2:]

    def security_key(self, level: int, key: bytes) -> bytes:
        response = self.request(bytes([0x27, level + 1]) + key)
        if not response or response[0] != 0x67:
            raise UdsError("SecurityAccess rechazó la llave")
        return response

    def routine(self, control: int, routine_id: int, data: bytes = b"") -> bytes:
        response = self.request(bytes([0x31, control, (routine_id >> 8) & 0xFF, routine_id & 0xFF]) + data)
        if not response or response[0] != 0x71:
            raise UdsError("Respuesta inesperada a RoutineControl")
        return response

    def write_data_by_id(self, did: int, data: bytes) -> bytes:
        response = self.request(bytes([0x2E, (did >> 8) & 0xFF, did & 0xFF]) + data)
        if len(response) < 3 or response[0] != 0x6E:
            raise UdsError("Respuesta inesperada a WriteDataByIdentifier")
        return response

    def tester_present(self, suppress: bool = True) -> bytes | None:
        sub = 0x80 if suppress else 0x00
        if suppress:
            try:
                self.isotp.request(bytes([0x3E, sub]))
            except TimeoutError:
                return None
            return None
        response = self.request(bytes([0x3E, sub]))
        if not response or response[0] != 0x7E:
            raise UdsError("Respuesta inesperada a TesterPresent")
        return response
