import { assertFlashSafe } from "./safety";
import type { SeedKeyProvider } from "./security";

export interface UdsLike {
  session(kind: number): Promise<Uint8Array>;
  request(payload: Uint8Array): Promise<Uint8Array>;
}

export class UdsFlashSession {
  state = "idle";
  block = 1;
  audit: string[] = [];

  constructor(
    private readonly uds: UdsLike,
    private readonly provider: SeedKeyProvider,
  ) {}

  async run(
    image: Uint8Array,
    gates: { engineOff: boolean; voltage: number | null; maintainer: boolean; authorized: boolean; confirmed: boolean },
  ): Promise<void> {
    assertFlashSafe(gates);
    if (image.length === 0) throw new Error("No hay archivo de calibración. El usuario debe aportar el archivo OEM.");
    this.audit.push("inicio de reprogramación");
    await this.uds.session(0x02);
    this.state = "programming";
    await this.unlock();
    const maxBlock = await this.requestDownload(image.length);
    this.state = "transfer";
    const payloadSize = Math.max(1, maxBlock - 2);
    for (let offset = 0; offset < image.length; offset += payloadSize) {
      await this.transfer(image.slice(offset, offset + payloadSize));
    }
    const exit = await this.uds.request(Uint8Array.of(0x37));
    if (exit[0] !== 0x77) throw new Error("RequestTransferExit rechazado");
    this.state = "done";
    this.audit.push("reprogramación terminada");
  }

  private async unlock(): Promise<void> {
    const seedResp = await this.uds.request(Uint8Array.of(0x27, 0x01));
    if (seedResp[0] !== 0x67) throw new Error("La ECU no entregó semilla");
    const seed = seedResp.slice(2);
    if (seed.length && seed.every((b) => b === 0)) return;
    const key = this.provider.computeKey(seed);
    const reply = await this.uds.request(Uint8Array.from([0x27, 0x02, ...key]));
    if (reply[0] !== 0x67) throw new Error("SecurityAccess rechazado");
    this.state = "unlocked";
  }

  private async requestDownload(size: number): Promise<number> {
    const payload = new Uint8Array(11);
    payload.set([0x34, 0x00, 0x44, 0, 0, 0, 0], 0);
    payload[7] = (size >>> 24) & 0xff;
    payload[8] = (size >>> 16) & 0xff;
    payload[9] = (size >>> 8) & 0xff;
    payload[10] = size & 0xff;
    const response = await this.uds.request(payload);
    if (response[0] !== 0x74) throw new Error("RequestDownload rechazado");
    const lengthBytes = (response[1]! >> 4) & 0x0f;
    if (!lengthBytes || response.length < 2 + lengthBytes) return 0x80;
    let value = 0;
    for (let i = 0; i < lengthBytes; i++) value = (value << 8) | response[2 + i]!;
    return value;
  }

  private async transfer(chunk: Uint8Array): Promise<void> {
    const payload = new Uint8Array(2 + chunk.length);
    payload[0] = 0x36;
    payload[1] = this.block & 0xff;
    payload.set(chunk, 2);
    const response = await this.uds.request(payload);
    if (response[0] !== 0x76) throw new Error(`TransferData falló en el bloque ${this.block}`);
    this.block = (this.block + 1) & 0xff;
    if (this.block === 0) this.block = 1;
  }
}
