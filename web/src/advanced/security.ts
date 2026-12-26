import { OEM_MESSAGE } from "./matrix";

export class SecurityDenied extends Error {}

export class SeedKeyProvider {
  constructor(
    readonly brand: string,
    readonly allowSimulator = false,
  ) {}

  computeKey(seed: Uint8Array): Uint8Array {
    if (this.allowSimulator) {
      return Uint8Array.from(seed, (b) => b ^ 0xa5);
    }
    throw new SecurityDenied(OEM_MESSAGE[this.brand] ?? "Se requiere el algoritmo OEM o licenciado.");
  }
}
