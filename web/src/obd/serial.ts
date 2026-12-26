import type { ByteTransport } from "./types";

const BAUD_CANDIDATES = [38400, 115200, 9600, 57600, 230400];

export function serialSupported(): boolean {
  return typeof navigator !== "undefined" && "serial" in navigator;
}

export class SerialTransport implements ByteTransport {
  readonly kind = "serial" as const;
  label = "USB serial";
  private port: SerialPort | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private buffer: number[] = [];

  async open(): Promise<void> {
    if (!serialSupported()) {
      throw new Error("Este navegador no expone Web Serial. Usa Chrome o Edge.");
    }
    this.port = await navigator.serial.requestPort();
    let lastError: unknown = null;
    for (const baud of BAUD_CANDIDATES) {
      try {
        await this.port.open({ baudRate: baud, dataBits: 8, stopBits: 1, parity: "none", bufferSize: 4096 });
        this.label = `USB serial @ ${baud} baud`;
        lastError = null;
        break;
      } catch (err) {
        lastError = err;
        try {
          await this.port.close();
        } catch {
          /* already closed */
        }
      }
    }
    if (!this.port.readable || !this.port.writable) {
      throw lastError instanceof Error ? lastError : new Error("No se pudo abrir el puerto serial");
    }
    this.reader = this.port.readable.getReader();
    this.writer = this.port.writable.getWriter();
    void this.pump();
  }

  async close(): Promise<void> {
    try {
      await this.reader?.cancel();
    } catch {
      /* ignore */
    }
    this.reader?.releaseLock();
    this.writer?.releaseLock();
    this.reader = null;
    this.writer = null;
    if (this.port) {
      try {
        await this.port.close();
      } catch {
        /* ignore */
      }
    }
    this.port = null;
    this.buffer = [];
  }

  async write(data: Uint8Array): Promise<void> {
    if (!this.writer) throw new Error("Puerto serial cerrado");
    await this.writer.write(data);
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

  private async pump(): Promise<void> {
    while (this.reader) {
      try {
        const { value, done } = await this.reader.read();
        if (done) break;
        if (value) this.buffer.push(...value);
      } catch {
        break;
      }
    }
  }
}
