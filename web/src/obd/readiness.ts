import type { ReadinessReport } from "./types";

const SPARK_B = [
  { bit: 0, name: "Falla de encendido" },
  { bit: 1, name: "Sistema de combustible" },
  { bit: 2, name: "Componentes integrales" },
];

const SPARK_C = [
  { bit: 0, name: "Catalizador" },
  { bit: 1, name: "Catalizador calentado" },
  { bit: 2, name: "Sistema evaporativo" },
  { bit: 3, name: "Aire secundario" },
  { bit: 4, name: "Refrigerante del A/C" },
  { bit: 5, name: "Sensor de oxígeno" },
  { bit: 6, name: "Calentador del sensor de oxígeno" },
  { bit: 7, name: "EGR / VVT" },
];

const COMP_C = [
  { bit: 0, name: "Catalizador NMHC" },
  { bit: 1, name: "Catalizador NOx / SCR" },
  { bit: 3, name: "Presión de sobrealimentación" },
  { bit: 5, name: "Sensor de gases de escape" },
  { bit: 6, name: "Filtro de partículas" },
  { bit: 7, name: "EGR / VVT" },
];

export function decodeReadiness(data: number[]): ReadinessReport | null {
  if (data.length < 4) return null;
  const a = data[0]!;
  const b = data[1]!;
  const c = data[2]!;
  const d = data[3]!;
  const compression = (b & 0x08) !== 0;
  const monitors: ReadinessReport["monitors"] = [];

  for (const item of SPARK_B) {
    const available = (b & (1 << item.bit)) !== 0;
    const incomplete = (b & (1 << (item.bit + 4))) !== 0;
    monitors.push({ name: item.name, available, complete: available && !incomplete });
  }

  const list = compression ? COMP_C : SPARK_C;
  for (const item of list) {
    const available = (c & (1 << item.bit)) !== 0;
    const incomplete = (d & (1 << item.bit)) !== 0;
    monitors.push({ name: item.name, available, complete: available && !incomplete });
  }

  return {
    milOn: (a & 0x80) !== 0,
    dtcCount: a & 0x7f,
    ignition: compression ? "compresion" : "chispa",
    monitors,
  };
}
