import { asciiFromBytes } from "./bytes";

export function parseVin(bytes: number[]): string | null {
  if (bytes.length === 0) return null;
  let data = bytes;
  if (data[0] === 0x49 && data[1] === 0x02) {
    data = data.slice(2);
    if (data[0] === 0x01) data = data.slice(1);
  }
  const vin = asciiFromBytes(data).replace(/[^A-HJ-NPR-Z0-9]/gi, "").toUpperCase();
  if (vin.length >= 17) return vin.slice(0, 17);
  if (vin.length >= 11) return vin;
  return vin.length ? vin : null;
}
