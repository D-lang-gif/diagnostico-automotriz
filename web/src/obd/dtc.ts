import table from "../../../shared/dtc-genericos-es.json";

const DESCRIPTIONS = table as Record<string, string>;

const LETTERS = ["P", "C", "B", "U"] as const;

export function decodeDtcBytes(a: number, b: number): string | null {
  if (a === 0 && b === 0) return null;
  const letter = LETTERS[(a >> 6) & 0x03];
  const d1 = (a >> 4) & 0x03;
  const d2 = (a & 0x0f).toString(16).toUpperCase();
  const d3 = ((b >> 4) & 0x0f).toString(16).toUpperCase();
  const d4 = (b & 0x0f).toString(16).toUpperCase();
  return `${letter}${d1}${d2}${d3}${d4}`;
}

export function encodeDtc(code: string): [number, number] {
  const letter = code[0]?.toUpperCase();
  const idx = LETTERS.indexOf(letter as (typeof LETTERS)[number]);
  if (idx < 0 || code.length !== 5) {
    throw new Error(`Código DTC inválido: ${code}`);
  }
  const d1 = parseInt(code[1] ?? "", 10);
  const rest = parseInt(code.slice(2), 16);
  if (Number.isNaN(d1) || Number.isNaN(rest) || d1 > 3) {
    throw new Error(`Código DTC inválido: ${code}`);
  }
  const a = (idx << 6) | (d1 << 4) | ((rest >> 8) & 0x0f);
  const b = rest & 0xff;
  return [a, b];
}

export function describeDtc(code: string): string {
  const known = DESCRIPTIONS[code.toUpperCase()];
  if (known) return known;
  const letter = code[0]?.toUpperCase();
  const family =
    letter === "P"
      ? "tren motriz"
      : letter === "C"
        ? "chasis"
        : letter === "B"
          ? "carrocería"
          : letter === "U"
            ? "red"
            : "desconocido";
  const generic = code[1] === "0" || code[1] === "2";
  if (generic) {
    return `Código genérico SAE J2012 de ${family} sin descripción en la tabla local`;
  }
  return `Código de fabricante (${family}); la descripción depende del OEM`;
}

export function parseDtcPayload(bytes: number[], modeResponse: number): string[] {
  if (bytes.length === 0) return [];
  let start = 0;
  if (bytes[0] === modeResponse) start = 1;
  const body = bytes.slice(start);
  if (body.length === 0) return [];

  // CAN ISO 15765-4: 43 <count> <dtc...>
  // Legacy: 43 <dtc pairs...> without a count byte.
  let pairs = body;
  if (body.length >= 1 && body.length === 1 + body[0]! * 2) {
    pairs = body.slice(1);
  }

  const codes: string[] = [];
  for (let i = 0; i + 1 < pairs.length; i += 2) {
    const code = decodeDtcBytes(pairs[i]!, pairs[i + 1]!);
    if (code) codes.push(code);
  }
  return codes;
}

export function dtcTableSize(): number {
  return Object.keys(DESCRIPTIONS).length;
}
