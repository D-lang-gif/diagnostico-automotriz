import { decodeDtcBytes, parseDtcPayload, describeDtc } from "./dtc";
import { Elm327Client } from "./elm327";
import { DASHBOARD_PIDS, decodePid, parsePidResponse, supportedFromMask } from "./pids";
import { decodeReadiness } from "./readiness";
import type { DtcRecord, PidSample, ReadinessReport, SessionSnapshot } from "./types";
import { parseVin } from "./vin";

export class DiagnosticSession {
  supportedPids: number[] = [];
  snapshot: SessionSnapshot;

  constructor(readonly client: Elm327Client) {
    this.snapshot = {
      source: client.kind,
      simulator: client.kind === "simulator",
      protocol: "",
      protocolNumber: "",
      vin: null,
      voltage: null,
      dtcs: [],
      freeze: [],
      freezeDtc: null,
      readiness: null,
      live: [],
    };
  }

  async start(): Promise<SessionSnapshot> {
    await this.client.connect();
    const proto = await this.client.initialize();
    this.snapshot.protocol = proto.protocol;
    this.snapshot.protocolNumber = proto.protocolNumber;
    await this.refreshIdentity();
    await this.discoverPids();
    await this.refreshDtcs();
    await this.refreshReadiness();
    return this.snapshot;
  }

  async refreshIdentity(): Promise<void> {
    try {
      this.snapshot.voltage = await this.client.readVoltage();
    } catch {
      this.snapshot.voltage = null;
    }
    try {
      const vinBytes = await this.client.obd("0902", 8000);
      this.snapshot.vin = parseVin(vinBytes);
    } catch {
      this.snapshot.vin = null;
    }
  }

  async discoverPids(): Promise<number[]> {
    const found: number[] = [];
    for (const base of [0x00, 0x20, 0x40, 0x60, 0x80, 0xa0, 0xc0]) {
      const cmd = `01${base.toString(16).toUpperCase().padStart(2, "0")}`;
      try {
        const bytes = await this.client.obd(cmd);
        const data = parsePidResponse(bytes, 0x41, base);
        if (!data) break;
        const pids = supportedFromMask(base, data);
        found.push(...pids);
        if (!pids.includes(base + 0x20)) break;
      } catch {
        break;
      }
    }
    this.supportedPids = found;
    return found;
  }

  async refreshDtcs(): Promise<DtcRecord[]> {
    const groups: Array<{ cmd: string; mode: number; status: DtcRecord["status"] }> = [
      { cmd: "03", mode: 0x43, status: "stored" },
      { cmd: "07", mode: 0x47, status: "pending" },
      { cmd: "0A", mode: 0x4a, status: "permanent" },
    ];
    const out: DtcRecord[] = [];
    for (const group of groups) {
      try {
        const bytes = await this.client.obd(group.cmd);
        const codes = parseDtcPayload(bytes, group.mode);
        for (const code of codes) {
          out.push({
            code,
            description: describeDtc(code),
            status: group.status,
            mil: group.status === "stored",
          });
        }
      } catch {
        /* some ECUs answer NO DATA when the list is empty */
      }
    }
    this.snapshot.dtcs = out;
    return out;
  }

  async clearDtcs(): Promise<void> {
    const bytes = await this.client.obd("04", 8000);
    if (bytes[0] === 0x7f) {
      throw new Error(`La ECU rechazó el borrado de DTC: ${bytes.map((b) => b.toString(16).padStart(2, "0")).join(" ")}`);
    }
    if (bytes.length > 0 && bytes[0] !== 0x44) {
      throw new Error("La ECU no confirmó el borrado de DTC");
    }
    await this.refreshDtcs();
    await this.refreshReadiness();
  }

  async refreshReadiness(): Promise<ReadinessReport | null> {
    try {
      const bytes = await this.client.obd("0101");
      const data = parsePidResponse(bytes, 0x41, 0x01);
      this.snapshot.readiness = data ? decodeReadiness(data) : null;
    } catch {
      this.snapshot.readiness = null;
    }
    return this.snapshot.readiness;
  }

  async readPid(pid: number, freeze = false): Promise<PidSample> {
    const mode = freeze ? "02" : "01";
    const expect = freeze ? 0x42 : 0x41;
    const cmd = `${mode}${pid.toString(16).toUpperCase().padStart(2, "0")}${freeze ? "00" : ""}`;
    const bytes = await this.client.obd(cmd);
    let data = parsePidResponse(bytes, expect, pid);
    if (freeze && data && data.length > 0) data = data.slice(1);
    if (!data) {
      return {
        pid,
        name: decodePid(pid, []).name,
        value: null,
        unit: decodePid(pid, []).unit,
        raw: bytes.map((b) => b.toString(16)).join(" "),
        supported: false,
      };
    }
    const decoded = decodePid(pid, data);
    return {
      pid,
      name: decoded.name,
      value: decoded.value,
      unit: decoded.unit,
      raw: data.map((b) => b.toString(16).toUpperCase().padStart(2, "0")).join(" "),
      supported: true,
    };
  }

  async pollLive(): Promise<PidSample[]> {
    const wanted = DASHBOARD_PIDS.filter((pid) => this.supportedPids.length === 0 || this.supportedPids.includes(pid));
    const samples: PidSample[] = [];
    for (const pid of wanted) {
      try {
        samples.push(await this.readPid(pid, false));
      } catch {
        samples.push({
          pid,
          name: decodePid(pid, []).name,
          value: null,
          unit: decodePid(pid, []).unit,
          raw: "",
          supported: false,
        });
      }
    }
    try {
      const voltage = await this.client.readVoltage();
      this.snapshot.voltage = voltage;
      samples.push({
        pid: -1,
        name: "Voltaje de batería (ATRV)",
        value: voltage,
        unit: "",
        raw: voltage,
        supported: true,
      });
    } catch {
      /* ATRV not available */
    }
    this.snapshot.live = samples;
    return samples;
  }

  async readFreezeFrame(): Promise<void> {
    try {
      const bytes = await this.client.obd("020200");
      if (bytes[0] === 0x42 && bytes.length >= 5) {
        const a = bytes[3]!;
        const b = bytes[4]!;
        this.snapshot.freezeDtc = decodeDtcBytes(a, b);
      } else {
        this.snapshot.freezeDtc = null;
      }
    } catch {
      this.snapshot.freezeDtc = null;
    }
    const freezePids = [0x04, 0x05, 0x0c, 0x0d, 0x11];
    const samples: PidSample[] = [];
    for (const pid of freezePids) {
      try {
        samples.push(await this.readPid(pid, true));
      } catch {
        /* PID not in freeze frame */
      }
    }
    this.snapshot.freeze = samples;
  }
}
