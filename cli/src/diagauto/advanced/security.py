from __future__ import annotations

OEM_MESSAGE = {
    "ford": "El seed-key o PIN de Ford requiere Ford Security / FDRS o un algoritmo licenciado. Esta herramienta no lo calcula.",
    "gm": "El seed-key o PIN de GM requiere SPS2 + ACDelco TDS o un algoritmo licenciado. Esta herramienta no lo calcula.",
    "nissan": "El seed-key o PIN de Nissan requiere NERS/CONSULT, gateway seguro o un algoritmo licenciado. Esta herramienta no lo calcula.",
}


class SecurityDenied(RuntimeError):
    pass


class SeedKeyProvider:
    """Proveedor enchufable. La implementación por defecto no inventa la llave."""

    def __init__(self, brand: str, allow_simulator: bool = False):
        self.brand = brand
        self.allow_simulator = allow_simulator

    def compute_key(self, seed: bytes, level: int) -> bytes:
        if self.allow_simulator:
            # Solo para el simulador etiquetado. No es un algoritmo de marca.
            return bytes((b ^ 0xA5) for b in seed)
        raise SecurityDenied(OEM_MESSAGE.get(self.brand, "Se requiere el algoritmo OEM o licenciado."))
