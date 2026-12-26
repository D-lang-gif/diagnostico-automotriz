export interface CanFrame {
  id: number;
  data: number[];
}

export function parseElmCanLine(line: string, headers: boolean): CanFrame | null {
  const clean = line.replace(/\s+/g, "").toUpperCase();
  if (!/^[0-9A-F]+$/.test(clean) || clean.length < 2) return null;

  if (headers) {
    if (clean.length >= 3 && clean.length % 2 === 1) {
      // 11-bit ID is 3 hex digits when ELM prints without spaces: 7E8...
      const id = parseInt(clean.slice(0, 3), 16);
      const data = hexPairs(clean.slice(3));
      return { id, data };
    }
    if (clean.length >= 8 && clean.length % 2 === 0) {
      // 29-bit ID printed as 8 hex digits
      const id = parseInt(clean.slice(0, 8), 16);
      const data = hexPairs(clean.slice(8));
      return { id, data };
    }
  }

  return { id: 0, data: hexPairs(clean) };
}

function hexPairs(hex: string): number[] {
  const even = hex.length % 2 === 0 ? hex : hex.slice(0, -1);
  const out: number[] = [];
  for (let i = 0; i + 1 < even.length; i += 2) {
    out.push(parseInt(even.slice(i, i + 2), 16));
  }
  return out;
}

export function reassembleIsoTp(frames: CanFrame[]): number[] {
  if (frames.length === 0) return [];
  const first = frames[0]!.data;
  if (first.length === 0) return [];
  const pci = first[0]!;
  const type = pci >> 4;

  if (type === 0) {
    const len = pci & 0x0f;
    return first.slice(1, 1 + len);
  }

  if (type === 1) {
    const len = ((pci & 0x0f) << 8) | (first[1] ?? 0);
    const payload = first.slice(2);
    for (let i = 1; i < frames.length; i++) {
      const data = frames[i]!.data;
      if (data.length === 0) continue;
      if ((data[0]! >> 4) !== 2) continue;
      payload.push(...data.slice(1));
    }
    return payload.slice(0, len);
  }

  // Adapter already assembled (CAF1) or raw payload without PCI
  return first;
}

export function extractObdBytes(lines: string[], headers: boolean): number[] {
  const frames: CanFrame[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (/^(SEARCHING|BUS INIT|STOPPED|NO DATA|UNABLE|ERROR|OK|\?)/i.test(trimmed)) continue;
    const numbered = trimmed.match(/^[0-9A-F]+:\s*(.*)$/i);
    const body = numbered ? numbered[1]! : trimmed;
    const frame = parseElmCanLine(body, headers);
    if (frame && frame.data.length) frames.push(frame);
  }
  if (frames.length === 0) return [];

  const looksIsoTp = frames.some((f) => {
    const pci = f.data[0] ?? 0;
    const t = pci >> 4;
    return t === 0 || t === 1 || t === 2;
  });

  if (headers && looksIsoTp) {
    return reassembleIsoTp(frames);
  }

  // CAF1 multi-line without headers: first line may be length, rest are payload chunks
  const joined: number[] = [];
  for (const frame of frames) joined.push(...frame.data);
  if (joined.length >= 2 && joined[0]! <= 0x40 && joined[1]! >= 0x41 && joined[1]! <= 0x4a) {
    return joined.slice(1);
  }
  return joined;
}
