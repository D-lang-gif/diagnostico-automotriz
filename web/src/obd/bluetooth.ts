import type { ByteTransport } from "./types";

const KNOWN_SERVICES = [
  "0000ffe0-0000-1000-8000-00805f9b34fb",
  "0000fff0-0000-1000-8000-00805f9b34fb",
  "6e400001-b5a3-f393-e0a9-e50e24dcca9e",
  "0000ffe5-0000-1000-8000-00805f9b34fb",
];

export function bluetoothSupported(): boolean {
  return typeof navigator !== "undefined" && "bluetooth" in navigator;
}

function normalizeUuid(input: string): string {
  const raw = input.trim().toLowerCase();
  if (/^[0-9a-f]{4}$/.test(raw)) return `0000${raw}-0000-1000-8000-00805f9b34fb`;
  return raw;
}

export class BluetoothTransport implements ByteTransport {
  readonly kind = "bluetooth" as const;
  label = "Bluetooth LE";
  private device: BluetoothDevice | null = null;
  private notifyChar: BluetoothRemoteGATTCharacteristic | null = null;
  private writeChar: BluetoothRemoteGATTCharacteristic | null = null;
  private buffer: number[] = [];

  constructor(private readonly customUuid?: string) {}

  async open(): Promise<void> {
    if (!bluetoothSupported()) {
      throw new Error("Este navegador no expone Web Bluetooth. Usa Chrome o Edge.");
    }
    const optional = [...KNOWN_SERVICES];
    if (this.customUuid) optional.push(normalizeUuid(this.customUuid));

    this.device = await navigator.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: optional,
    });
    this.label = `BLE ${this.device.name ?? this.device.id}`;
    const server = await this.device.gatt?.connect();
    if (!server) throw new Error("No se pudo conectar GATT");

    const services = await server.getPrimaryServices();
    for (const service of services) {
      const chars = await service.getCharacteristics();
      for (const ch of chars) {
        if (!this.notifyChar && (ch.properties.notify || ch.properties.indicate)) this.notifyChar = ch;
        if (!this.writeChar && (ch.properties.write || ch.properties.writeWithoutResponse)) this.writeChar = ch;
      }
    }
    if (!this.notifyChar) throw new Error("El dispositivo BLE no expone una característica de notificación");
    if (!this.writeChar) throw new Error("El dispositivo BLE no expone una característica de escritura");
    await this.notifyChar.startNotifications();
    this.notifyChar.addEventListener("characteristicvaluechanged", (ev) => {
      const target = ev.target as BluetoothRemoteGATTCharacteristic;
      const value = target.value;
      if (!value) return;
      for (let i = 0; i < value.byteLength; i++) this.buffer.push(value.getUint8(i));
    });
  }

  async close(): Promise<void> {
    try {
      await this.notifyChar?.stopNotifications();
    } catch {
      /* ignore */
    }
    this.device?.gatt?.disconnect();
    this.notifyChar = null;
    this.writeChar = null;
    this.device = null;
    this.buffer = [];
  }

  async write(data: Uint8Array): Promise<void> {
    if (!this.writeChar) throw new Error("BLE desconectado");
    const chunkSize = 20;
    for (let i = 0; i < data.length; i += chunkSize) {
      const slice = data.slice(i, i + chunkSize);
      if (this.writeChar.properties.writeWithoutResponse) {
        await this.writeChar.writeValueWithoutResponse(slice);
      } else {
        await this.writeChar.writeValue(slice);
      }
    }
  }

  async read(timeoutMs: number): Promise<Uint8Array> {
    const start = Date.now();
    while (this.buffer.length === 0 && Date.now() - start < timeoutMs) {
      await new Promise((r) => setTimeout(r, 15));
    }
    if (this.buffer.length === 0) return new Uint8Array();
    const out = Uint8Array.from(this.buffer);
    this.buffer = [];
    return out;
  }
}
