from __future__ import annotations

MIN_FLASH_VOLTAGE = 12.5


class SafetyError(RuntimeError):
    pass


def parse_voltage(text: str | None) -> float | None:
    if not text:
        return None
    digits = "".join(ch if ch.isdigit() or ch == "." else " " for ch in text).split()
    if not digits:
        return None
    try:
        return float(digits[0])
    except ValueError:
        return None


def assert_flash_safe(*, engine_off: bool, voltage: float | None, maintainer: bool, authorized: bool, confirmed: bool) -> None:
    if not authorized:
        raise SafetyError("Escritura y reprogramación deshabilitadas. Activa el rol autorizado.")
    if not confirmed:
        raise SafetyError("Falta la confirmación explícita. Reprogramar puede inutilizar el módulo.")
    if not engine_off:
        raise SafetyError("El motor debe estar apagado.")
    if not maintainer:
        raise SafetyError("Conecta un mantenedor de batería antes de reprogramar.")
    if voltage is None:
        raise SafetyError("No hay lectura de voltaje. No se inicia la reprogramación.")
    if voltage < MIN_FLASH_VOLTAGE:
        raise SafetyError(f"Voltaje {voltage:.2f} V por debajo de {MIN_FLASH_VOLTAGE:.1f} V. Se aborta.")
