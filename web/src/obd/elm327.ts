import { concatBytes, sleep } from "./bytes";
import { extractObdBytes } from "./isotp";
import type { AuditEntry, ByteTransport } from "./types";

const PROMPT = 0x3e; // '>'

export class Elm327Error extends Error {
  constructor(message: string) {
    super(message);
    this.name = "Elm327Error";
  }
}

export interface InitStep {
  name: string;
  ok: boolean;
  detail: string;
}

export interface InitReport {
  steps: InitStep[];
  protocol: string;
  protocolNumber: string;
}

export class Elm327Client {
  headers = true;
  echo = false;
  spaces = false;
  protocol = "";
  protocolNumber = "";
  readonly audit: AuditEntry[] = [];

  constructor(private readonly transport: ByteTransport) {}

  get kind() {
    return this.transport.kind;
  }

  get label() {
    return this.transport.label;
  }

  async connect(): Promise<void> {
    await this.transport.open();
    this.log("SYS", `Transporte abierto: ${this.transport.label}`);
  }

  async disconnect(): Promise<void> {
    await this.transport.close();
    this.log("SYS", "Transporte cerrado");
  }

  async initialize(): Promise<{ protocol: string; protocolNumber: string }> {
    const report = await this.initializeDetailed();
    const failed = report.steps.find((s) => !s.ok);
    if (failed) {
      throw new Elm327Error(`Falló el paso ${failed.name}: ${failed.detail}`);
    }
    return { protocol: this.protocol, protocolNumber: this.protocolNumber };
  }

  async initializeDetailed(): Promise<InitReport> {
    const steps: InitStep[] = [];
    const run = async (name: string, fn: () => Promise<string>) => {
      try {
        const detail = await fn();
        steps.push({ name, ok: true, detail });
        return true;
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        steps.push({ name, ok: false, detail });
        this.log("SYS", `Paso fallido ${name}: ${detail}`);
        return false;
      }
    };

    if (!(await run("ATZ", async () => {
      const r = await this.command("ATZ", 3000);
      await sleep(400);
      return r || "reinicio enviado";
    }))) return { steps, protocol: "", protocolNumber: "" };

    if (!(await run("ATE0", async () => {
      const r = await this.command("ATE0");
      this.echo = false;
      return r || "OK";
    }))) return { steps, protocol: "", protocolNumber: "" };

    if (!(await run("ATL0", async () => (await this.command("ATL0")) || "OK"))) {
      return { steps, protocol: "", protocolNumber: "" };
    }
    if (!(await run("ATS0", async () => {
      const r = await this.command("ATS0");
      this.spaces = false;
      return r || "OK";
    }))) return { steps, protocol: "", protocolNumber: "" };

    if (!(await run("ATH1", async () => {
      const r = await this.command("ATH1");
      this.headers = true;
      return r || "OK";
    }))) return { steps, protocol: "", protocolNumber: "" };

    if (!(await run("ATSP0", async () => (await this.command("ATSP0")) || "OK"))) {
      return { steps, protocol: "", protocolNumber: "" };
    }

    if (!(await run("0100", async () => {
      const r = await this.command("0100", 12000);
      if (/NO DATA|UNABLE TO CONNECT|CAN ERROR|BUS INIT: ERROR/i.test(r)) {
        throw new Elm327Error(r);
      }
      return r;
    }))) return { steps, protocol: "", protocolNumber: "" };

    if (!(await run("ATDPN", async () => {
      const dpn = (await this.command("ATDPN")).replace(/\s+/g, "");
      this.protocolNumber = dpn;
      return dpn;
    }))) return { steps, protocol: "", protocolNumber: "" };

    await run("ATDP", async () => {
      const dp = await this.command("ATDP");
      this.protocol = dp || this.protocolNumber;
      return this.protocol;
    });

    this.log("SYS", `Protocolo detectado: ${this.protocol} (${this.protocolNumber})`);
    return { steps, protocol: this.protocol, protocolNumber: this.protocolNumber };
  }

  async command(cmd: string, timeoutMs = 4000): Promise<string> {
    const payload = new TextEncoder().encode(`${cmd}\r`);
    this.log("TX", cmd);
    await this.transport.write(payload);
    const raw = await this.readUntilPrompt(timeoutMs);
    const text = new TextDecoder().decode(raw).replace(/\r/g, "\n");
    this.log("RX", text.replace(/\n+/g, " | ").trim());
    return this.normalizeResponse(cmd, text);
  }

  async obd(cmd: string, timeoutMs = 5000): Promise<number[]> {
    const text = await this.command(cmd, timeoutMs);
    if (/NO DATA|UNABLE TO CONNECT|CAN ERROR|BUS INIT: ERROR|STOPPED/i.test(text)) {
      throw new Elm327Error(`Sin respuesta OBD para ${cmd}: ${text}`);
    }
    const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
    return extractObdBytes(lines, this.headers);
  }

  async readVoltage(): Promise<string> {
    const text = await this.command("ATRV");
    return text.replace(/\s+/g, " ").trim();
  }

  private async readUntilPrompt(timeoutMs: number): Promise<Uint8Array> {
    const deadline = Date.now() + timeoutMs;
    const chunks: Uint8Array[] = [];
    while (Date.now() < deadline) {
      const remaining = Math.max(50, deadline - Date.now());
      const chunk = await this.transport.read(remaining);
      if (chunk.length) chunks.push(chunk);
      const all = concatBytes(chunks);
      if (all.includes(PROMPT)) {
        const idx = all.lastIndexOf(PROMPT);
        return all.slice(0, idx);
      }
    }
    throw new Elm327Error("Tiempo de espera agotado esperando el prompt '>' del ELM327");
  }

  private normalizeResponse(cmd: string, text: string): string {
    let lines = text
      .split(/\n+/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && l !== ">");
    if (this.echo || lines[0]?.toUpperCase() === cmd.toUpperCase()) {
      if (lines[0]?.replace(/\s+/g, "").toUpperCase() === cmd.replace(/\s+/g, "").toUpperCase()) {
        lines = lines.slice(1);
      }
    }
    lines = lines.filter((l) => l.toUpperCase() !== "OK" || cmd.toUpperCase().startsWith("AT"));
    if (lines.some((l) => l === "?")) {
      throw new Elm327Error(`Comando no reconocido: ${cmd}`);
    }
    return lines.join("\n");
  }

  private log(dir: AuditEntry["dir"], text: string): void {
    this.audit.push({ ts: new Date().toISOString(), dir, text });
  }
}
