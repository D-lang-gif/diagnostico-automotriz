export interface PidDefinition {
  pid: number;
  name: string;
  unit: string;
  bytes: number;
  decode: (data: number[]) => number | string | null;
}

function u16(data: number[]): number {
  return ((data[0] ?? 0) << 8) | (data[1] ?? 0);
}

function pct(a: number): number {
  return (a * 100) / 255;
}

function trim(a: number): number {
  return ((a - 128) * 100) / 128;
}

export const PID_DEFS: Record<number, PidDefinition> = {
  0x01: {
    pid: 0x01,
    name: "Estado de monitores desde el borrado",
    unit: "",
    bytes: 4,
    decode: (d) => `${d[0] ?? 0} DTCs, MIL ${(d[0] ?? 0) & 0x80 ? "encendida" : "apagada"}`,
  },
  0x03: {
    pid: 0x03,
    name: "Estado del sistema de combustible",
    unit: "",
    bytes: 2,
    decode: (d) => fuelStatus(d[0] ?? 0),
  },
  0x04: { pid: 0x04, name: "Carga calculada del motor", unit: "%", bytes: 1, decode: (d) => pct(d[0] ?? 0) },
  0x05: { pid: 0x05, name: "Temperatura del refrigerante", unit: "°C", bytes: 1, decode: (d) => (d[0] ?? 0) - 40 },
  0x06: { pid: 0x06, name: "Ajuste de combustible a corto plazo B1", unit: "%", bytes: 1, decode: (d) => trim(d[0] ?? 0) },
  0x07: { pid: 0x07, name: "Ajuste de combustible a largo plazo B1", unit: "%", bytes: 1, decode: (d) => trim(d[0] ?? 0) },
  0x08: { pid: 0x08, name: "Ajuste de combustible a corto plazo B2", unit: "%", bytes: 1, decode: (d) => trim(d[0] ?? 0) },
  0x09: { pid: 0x09, name: "Ajuste de combustible a largo plazo B2", unit: "%", bytes: 1, decode: (d) => trim(d[0] ?? 0) },
  0x0a: { pid: 0x0a, name: "Presión de combustible", unit: "kPa", bytes: 1, decode: (d) => (d[0] ?? 0) * 3 },
  0x0b: { pid: 0x0b, name: "Presión absoluta del múltiple (MAP)", unit: "kPa", bytes: 1, decode: (d) => d[0] ?? 0 },
  0x0c: { pid: 0x0c, name: "Régimen del motor", unit: "rpm", bytes: 2, decode: (d) => u16(d) / 4 },
  0x0d: { pid: 0x0d, name: "Velocidad del vehículo", unit: "km/h", bytes: 1, decode: (d) => d[0] ?? 0 },
  0x0e: { pid: 0x0e, name: "Avance de encendido", unit: "°", bytes: 1, decode: (d) => (d[0] ?? 0) / 2 - 64 },
  0x0f: { pid: 0x0f, name: "Temperatura del aire de admisión", unit: "°C", bytes: 1, decode: (d) => (d[0] ?? 0) - 40 },
  0x10: { pid: 0x10, name: "Flujo de masa de aire (MAF)", unit: "g/s", bytes: 2, decode: (d) => u16(d) / 100 },
  0x11: { pid: 0x11, name: "Posición del acelerador", unit: "%", bytes: 1, decode: (d) => pct(d[0] ?? 0) },
  0x14: { pid: 0x14, name: "Sensor O2 B1S1 voltaje", unit: "V", bytes: 2, decode: (d) => (d[0] ?? 0) / 200 },
  0x15: { pid: 0x15, name: "Sensor O2 B1S2 voltaje", unit: "V", bytes: 2, decode: (d) => (d[0] ?? 0) / 200 },
  0x1f: { pid: 0x1f, name: "Tiempo desde el arranque", unit: "s", bytes: 2, decode: (d) => u16(d) },
  0x21: { pid: 0x21, name: "Distancia con MIL encendida", unit: "km", bytes: 2, decode: (d) => u16(d) },
  0x2f: { pid: 0x2f, name: "Nivel de combustible", unit: "%", bytes: 1, decode: (d) => pct(d[0] ?? 0) },
  0x33: { pid: 0x33, name: "Presión barométrica", unit: "kPa", bytes: 1, decode: (d) => d[0] ?? 0 },
  0x42: { pid: 0x42, name: "Voltaje del módulo de control", unit: "V", bytes: 2, decode: (d) => u16(d) / 1000 },
  0x46: { pid: 0x46, name: "Temperatura ambiente", unit: "°C", bytes: 1, decode: (d) => (d[0] ?? 0) - 40 },
  0x5c: { pid: 0x5c, name: "Temperatura del aceite del motor", unit: "°C", bytes: 1, decode: (d) => (d[0] ?? 0) - 40 },
};

export const DASHBOARD_PIDS = [0x0c, 0x0d, 0x05, 0x04, 0x10, 0x11, 0x06, 0x07, 0x14, 0x0f, 0x0b, 0x0e, 0x42];

function fuelStatus(a: number): string {
  const map: Record<number, string> = {
    0x01: "Lazo abierto por temperatura insuficiente",
    0x02: "Lazo cerrado, usa sensor de oxígeno",
    0x04: "Lazo abierto por carga o corte de combustible",
    0x08: "Lazo abierto por falla del sistema",
    0x10: "Lazo cerrado con falla en un sensor de oxígeno",
  };
  return map[a] ?? `Estado 0x${a.toString(16).toUpperCase()}`;
}

export function supportedFromMask(basePid: number, maskBytes: number[]): number[] {
  if (maskBytes.length < 4) return [];
  const mask =
    ((maskBytes[0]! << 24) >>> 0) +
    ((maskBytes[1]! << 16) >>> 0) +
    ((maskBytes[2]! << 8) >>> 0) +
    (maskBytes[3]! >>> 0);
  const out: number[] = [];
  for (let i = 0; i < 32; i++) {
    if (mask & (1 << (31 - i))) {
      out.push(basePid + i + 1);
    }
  }
  return out;
}

export function decodePid(pid: number, data: number[]): { name: string; value: number | string | null; unit: string } {
  const def = PID_DEFS[pid];
  if (!def) {
    return { name: `PID ${pid.toString(16).toUpperCase().padStart(2, "0")}`, value: data.map((b) => b.toString(16)).join(" "), unit: "" };
  }
  if (data.length < def.bytes) {
    return { name: def.name, value: null, unit: def.unit };
  }
  const value = def.decode(data);
  if (typeof value === "number") {
    return { name: def.name, value: Math.round(value * 100) / 100, unit: def.unit };
  }
  return { name: def.name, value, unit: def.unit };
}

export function parsePidResponse(bytes: number[], expectedMode: number, expectedPid: number): number[] | null {
  if (bytes.length < 2) return null;
  if (bytes[0] !== expectedMode || bytes[1] !== expectedPid) return null;
  return bytes.slice(2);
}
