import { encodeDtc } from "./dtc";
import type { ByteTransport } from "./types";

/**
 * ECU de laboratorio que habla el dialecto ELM327.
 * Solo se usa cuando el operador elige de forma explícita el modo simulador.
 */
export class SimulatorTransport implements ByteTransport {
  readonly kind = "simulator" as const;
  readonly label = "SIMULADOR (sin vehículo)";
  private openFlag = false;
  private rx: number[] = [];
  private headers = true;
  private echo = true;
  private linefeeds = true;
  private spaces = true;
  private started = Date.now();
  private stored = ["P0300", "P0171"];
  private pending = ["P0420"];
  private permanent = ["P0300"];
  private mil = true;

  async open(): Promise<void> {
    this.openFlag = true;
    this.started = Date.now();
    this.rx = [];
  }

  async close(): Promise<void> {
    this.openFlag = false;
    this.rx = [];
  }

  async write(data: Uint8Array): Promise<void> {
    if (!this.openFlag) throw new Error("Simulador cerrado");
    const text = new TextDecoder().decode(data);
    const cmd = text.replace(/\r/g, "").trim().toUpperCase();
    const body = this.handle(cmd);
    const nl = this.linefeeds ? "\r\n" : "\r";
    let out = "";
    if (this.echo) out += `${cmd}${nl}`;
    out += body.split("\n").join(nl);
    if (body.length) out += nl;
    out += ">";
    this.rx.push(...new TextEncoder().encode(out));
  }

  async read(timeoutMs: number): Promise<Uint8Array> {
    const start = Date.now();
    while (this.rx.length === 0 && Date.now() - start < timeoutMs) {
      await new Promise((r) => setTimeout(r, 5));
    }
    const out = Uint8Array.from(this.rx);
    this.rx = [];
    return out;
  }

  private handle(cmd: string): string {
    if (cmd === "ATZ" || cmd === "ATWS") {
      this.headers = false;
      this.echo = true;
      this.linefeeds = true;
      this.spaces = true;
      return "ELM327 v1.5 SIM";
    }
    if (cmd === "ATI") return "ELM327 v1.5 SIM";
    if (cmd === "ATE0") {
      this.echo = false;
      return "OK";
    }
    if (cmd === "ATE1") {
      this.echo = true;
      return "OK";
    }
    if (cmd === "ATL0") {
      this.linefeeds = false;
      return "OK";
    }
    if (cmd === "ATL1") {
      this.linefeeds = true;
      return "OK";
    }
    if (cmd === "ATS0") {
      this.spaces = false;
      return "OK";
    }
    if (cmd === "ATS1") {
      this.spaces = true;
      return "OK";
    }
    if (cmd === "ATH0") {
      this.headers = false;
      return "OK";
    }
    if (cmd === "ATH1") {
      this.headers = true;
      return "OK";
    }
    if (cmd === "ATSP0") return "OK";
    if (cmd === "ATDPN") return "A6";
    if (cmd === "ATDP") return "AUTO, ISO 15765-4 (CAN 11/500)";
    if (cmd === "ATRV") return "12.4V";
    if (cmd === "ATD") return "OK";

    if (/^01[0-9A-F]{2}$/.test(cmd)) return this.mode01(parseInt(cmd.slice(2), 16));
    if (/^02[0-9A-F]{2}/.test(cmd)) return this.mode02(parseInt(cmd.slice(2, 4), 16));
    if (cmd === "03") return this.dtcResponse(0x43, this.stored);
    if (cmd === "07") return this.dtcResponse(0x47, this.pending);
    if (cmd === "0A") return this.dtcResponse(0x4a, this.permanent);
    if (cmd === "04") {
      this.stored = [];
      this.pending = [];
      this.mil = false;
      return this.frame([0x44]);
    }
    if (cmd === "0902") return this.vin();
    if (cmd.startsWith("AT")) return "?";
    return "NO DATA";
  }

  private t(): number {
    return (Date.now() - this.started) / 1000;
  }

  private mode01(pid: number): string {
    const supported: Record<number, number[]> = {
      0x00: [0xbe, 0x3f, 0xb8, 0x13],
      0x20: [0x80, 0x01, 0x80, 0x01],
      0x40: [0x44, 0x00, 0x00, 0x00],
    };
    if (supported[pid]) return this.frame([0x41, pid, ...supported[pid]!]);

    const wave = Math.sin(this.t() / 3);
    switch (pid) {
      case 0x01: {
        const a = (this.mil ? 0x80 : 0x00) | this.stored.length;
        return this.frame([0x41, 0x01, a, 0x07, 0xe1, 0x00]);
      }
      case 0x03:
        return this.frame([0x41, 0x03, 0x02, 0x00]);
      case 0x04:
        return this.frame([0x41, 0x04, Math.round(40 + wave * 10)]);
      case 0x05:
        return this.frame([0x41, 0x05, 90 + 40]);
      case 0x06:
        return this.frame([0x41, 0x06, 128 + Math.round(wave * 4)]);
      case 0x07:
        return this.frame([0x41, 0x07, 130]);
      case 0x0b:
        return this.frame([0x41, 0x0b, 35]);
      case 0x0c: {
        const rpm = Math.round(820 + wave * 40);
        const raw = rpm * 4;
        return this.frame([0x41, 0x0c, (raw >> 8) & 0xff, raw & 0xff]);
      }
      case 0x0d:
        return this.frame([0x41, 0x0d, 0]);
      case 0x0e:
        return this.frame([0x41, 0x0e, Math.round((12 + 64) * 2)]);
      case 0x0f:
        return this.frame([0x41, 0x0f, 28 + 40]);
      case 0x10: {
        const maf = Math.round((3.2 + wave * 0.2) * 100);
        return this.frame([0x41, 0x10, (maf >> 8) & 0xff, maf & 0xff]);
      }
      case 0x11:
        return this.frame([0x41, 0x11, 38]);
      case 0x14:
        return this.frame([0x41, 0x14, 120, 128]);
      case 0x1f: {
        const s = Math.round(this.t());
        return this.frame([0x41, 0x1f, (s >> 8) & 0xff, s & 0xff]);
      }
      case 0x2f:
        return this.frame([0x41, 0x2f, 160]);
      case 0x42: {
        const mv = 12400;
        return this.frame([0x41, 0x42, (mv >> 8) & 0xff, mv & 0xff]);
      }
      default:
        return "NO DATA";
    }
  }

  private mode02(pid: number): string {
    if (pid === 0x02) {
      const [a, b] = encodeDtc("P0300");
      return this.frame([0x42, 0x02, 0x00, a, b]);
    }
    if (pid === 0x0c) return this.frame([0x42, 0x0c, 0x00, 0x0c, 0x80]);
    if (pid === 0x0d) return this.frame([0x42, 0x0d, 0x00, 0x00]);
    if (pid === 0x05) return this.frame([0x42, 0x05, 0x00, 0x7a]);
    if (pid === 0x04) return this.frame([0x42, 0x04, 0x00, 0x40]);
    if (pid === 0x11) return this.frame([0x42, 0x11, 0x00, 0x28]);
    return "NO DATA";
  }

  private dtcResponse(mode: number, codes: string[]): string {
    const payload = [mode, codes.length];
    for (const code of codes) payload.push(...encodeDtc(code));
    return this.frame(payload);
  }

  private vin(): string {
    const vin = "S1MRMV00LAB000001";
    const bytes = [0x49, 0x02, 0x01, ...Array.from(vin, (c) => c.charCodeAt(0))];
    return this.multiFrame(bytes);
  }

  private frame(payload: number[]): string {
    const pci = payload.length;
    const data = [pci, ...payload];
    while (data.length < 8) data.push(0x00);
    return this.formatCan(0x7e8, data);
  }

  private multiFrame(payload: number[]): string {
    const lines: string[] = [];
    const firstLen = Math.min(6, payload.length);
    const ff = [0x10 | ((payload.length >> 8) & 0x0f), payload.length & 0xff, ...payload.slice(0, firstLen)];
    while (ff.length < 8) ff.push(0x00);
    lines.push(this.formatCan(0x7e8, ff));
    let offset = firstLen;
    let seq = 1;
    while (offset < payload.length) {
      const chunk = payload.slice(offset, offset + 7);
      const cf = [0x20 | (seq & 0x0f), ...chunk];
      while (cf.length < 8) cf.push(0x00);
      lines.push(this.formatCan(0x7e8, cf));
      offset += 7;
      seq += 1;
    }
    return lines.join("\n");
  }

  private formatCan(id: number, data: number[]): string {
    const hex = data.map((b) => b.toString(16).toUpperCase().padStart(2, "0"));
    const idHex = id.toString(16).toUpperCase();
    if (this.headers) {
      return this.spaces ? `${idHex} ${hex.join(" ")}` : `${idHex}${hex.join("")}`;
    }
    const payload = hex.slice(1); // CAF-like without PCI when headers off
    return this.spaces ? payload.join(" ") : payload.join("");
  }
}
