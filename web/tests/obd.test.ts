import { describe, expect, it } from "vitest";
import { decodeDtcBytes, describeDtc, encodeDtc, parseDtcPayload } from "../src/obd/dtc";
import { Elm327Client } from "../src/obd/elm327";
import { extractObdBytes, reassembleIsoTp } from "../src/obd/isotp";
import { decodePid, supportedFromMask } from "../src/obd/pids";
import { decodeReadiness } from "../src/obd/readiness";
import { DiagnosticSession } from "../src/obd/session";
import { SimulatorTransport } from "../src/obd/simulator";
import { parseVin } from "../src/obd/vin";

describe("DTC SAE J2012", () => {
  it("decodifica P0300 y P0171", () => {
    expect(decodeDtcBytes(0x03, 0x00)).toBe("P0300");
    expect(decodeDtcBytes(0x01, 0x71)).toBe("P0171");
    expect(encodeDtc("P0420")).toEqual([0x04, 0x20]);
  });

  it("describe códigos genéricos en español", () => {
    expect(describeDtc("P0300")).toMatch(/encendido/i);
  });

  it("lee la lista CAN con byte de conteo", () => {
    expect(parseDtcPayload([0x43, 0x02, 0x03, 0x00, 0x01, 0x71], 0x43)).toEqual(["P0300", "P0171"]);
  });
});

describe("PID SAE J1979", () => {
  it("calcula RPM, velocidad y temperatura", () => {
    expect(decodePid(0x0c, [0x1a, 0xf8]).value).toBe(1726);
    expect(decodePid(0x0d, [0x3c]).value).toBe(60);
    expect(decodePid(0x05, [0x7b]).value).toBe(83);
    expect(decodePid(0x0c, [0x1a, 0xf8]).unit).toBe("rpm");
  });

  it("interpreta la máscara de PID soportados", () => {
    const pids = supportedFromMask(0x00, [0xbe, 0x3f, 0xb8, 0x13]);
    expect(pids).toContain(0x10);
    expect(pids).toContain(0x0c);
    expect(pids).toContain(0x0d);
    expect(pids).toContain(0x20);
  });
});

describe("ISO-TP y VIN", () => {
  it("reensambla un VIN multi-trama", () => {
    const payload = reassembleIsoTp([
      { id: 0x7e8, data: [0x10, 0x14, 0x49, 0x02, 0x01, 0x31, 0x44, 0x34] },
      { id: 0x7e8, data: [0x21, 0x47, 0x50, 0x30, 0x30, 0x52, 0x35, 0x35] },
      { id: 0x7e8, data: [0x22, 0x42, 0x30, 0x31, 0x32, 0x33, 0x34, 0x35] },
    ]);
    expect(parseVin(payload)).toBe("1D4GP00R55B012345");
  });

  it("extrae bytes OBD con encabezado ELM", () => {
    const bytes = extractObdBytes(["7E806410C1AF80000"], true);
    expect(bytes.slice(0, 4)).toEqual([0x41, 0x0c, 0x1a, 0xf8]);
  });
});

describe("monitores", () => {
  it("lee MIL y monitores de chispa", () => {
    const report = decodeReadiness([0x81, 0x07, 0xe1, 0x00]);
    expect(report?.milOn).toBe(true);
    expect(report?.dtcCount).toBe(1);
    expect(report?.ignition).toBe("chispa");
  });
});

describe("simulador ELM327", () => {
  it("inicializa, lee VIN, DTC y RPM sin presentarlo como vehículo real", async () => {
    const client = new Elm327Client(new SimulatorTransport());
    const session = new DiagnosticSession(client);
    const snap = await session.start();
    expect(snap.simulator).toBe(true);
    expect(snap.vin).toBe("S1MRMV00LAB000001");
    expect(snap.dtcs.map((d) => d.code)).toEqual(expect.arrayContaining(["P0300", "P0171", "P0420"]));
    const rpm = await session.readPid(0x0c);
    expect(typeof rpm.value).toBe("number");
    expect(client.audit.some((e) => e.dir === "TX" && e.text === "ATZ")).toBe(true);
    await client.disconnect();
  });
});
