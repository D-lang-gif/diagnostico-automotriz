import type { UdsLike } from "./flash";

/** ECU de laboratorio. No representa Ford, GM ni Nissan. */
export class BrandSimulatorUds implements UdsLike {
  readonly label = "SIMULADOR DE MARCA";

  async session(kind: number): Promise<Uint8Array> {
    return Uint8Array.of(0x50, kind);
  }

  async request(payload: Uint8Array): Promise<Uint8Array> {
    const sid = payload[0] ?? 0;
    if (sid === 0x27 && payload[1] === 0x01) return Uint8Array.of(0x67, 0x01, 0x11, 0x22);
    if (sid === 0x27 && payload[1] === 0x02) return Uint8Array.of(0x67, 0x02);
    if (sid === 0x34) return Uint8Array.of(0x74, 0x20, 0x00, 0x82);
    if (sid === 0x36) return Uint8Array.of(0x76, payload[1] ?? 1);
    if (sid === 0x37) return Uint8Array.of(0x77);
    if (sid === 0x22) return Uint8Array.of(0x62, payload[1] ?? 0, payload[2] ?? 0, 0x00);
    if (sid === 0x3e) return Uint8Array.of(0x7e, 0x00);
    return Uint8Array.of(0x7f, sid, 0x11);
  }
}
