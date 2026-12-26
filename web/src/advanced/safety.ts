export const MIN_FLASH_VOLTAGE = 12.5;

export function parseVoltage(text: string | null | undefined): number | null {
  if (!text) return null;
  const match = text.replace(",", ".").match(/(\d+(?:\.\d+)?)/);
  return match ? Number(match[1]) : null;
}

export function assertFlashSafe(input: {
  engineOff: boolean;
  voltage: number | null;
  maintainer: boolean;
  authorized: boolean;
  confirmed: boolean;
}): void {
  if (!input.authorized) throw new Error("Escritura y reprogramación deshabilitadas. Activa el rol autorizado en Ajustes.");
  if (!input.confirmed) throw new Error("Falta la confirmación explícita. Reprogramar puede inutilizar el módulo.");
  if (!input.engineOff) throw new Error("El motor debe estar apagado.");
  if (!input.maintainer) throw new Error("Conecta un mantenedor de batería antes de reprogramar.");
  if (input.voltage === null) throw new Error("No hay lectura de voltaje. No se inicia la reprogramación.");
  if (input.voltage < MIN_FLASH_VOLTAGE) {
    throw new Error(`Voltaje ${input.voltage.toFixed(2)} V por debajo de ${MIN_FLASH_VOLTAGE.toFixed(1)} V. Se aborta.`);
  }
}
