/**
 * Zero-dependency ISO/IEC 18004 QR Code encoder (Byte mode, Error Correction Level L, Versions 1–10)
 * + compact Unicode half-block terminal renderer.
 *
 * Capacity at EC Level L: up to 271 UTF-8 bytes (Version 10, 57x57), easily covering OAuth device URLs.
 */

// GF(256) with primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11d).
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

const gfMul = (a: number, b: number): number =>
  a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];

const rsGeneratorPoly = (degree: number): Uint8Array => {
  let poly: Uint8Array = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
};

const rsComputeRemainder = (data: Uint8Array, ecCount: number): Uint8Array => {
  const gen = rsGeneratorPoly(ecCount);
  const rem = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecCount - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecCount; j++) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return rem;
};

interface VersionSpec {
  readonly version: number;
  readonly totalCodewords: number;
  readonly ecPerBlock: number;
  readonly blocksGroup1: number;
  readonly dataPerBlock1: number;
  readonly blocksGroup2: number;
  readonly dataPerBlock2: number;
  readonly alignments: ReadonlyArray<number>;
}

// ISO/IEC 18004 Table 9 (Error Correction Level L, Versions 1–10).
const VERSION_SPECS: ReadonlyArray<VersionSpec> = [
  { version: 1, totalCodewords: 26, ecPerBlock: 7, blocksGroup1: 1, dataPerBlock1: 19, blocksGroup2: 0, dataPerBlock2: 0, alignments: [] },
  { version: 2, totalCodewords: 44, ecPerBlock: 10, blocksGroup1: 1, dataPerBlock1: 34, blocksGroup2: 0, dataPerBlock2: 0, alignments: [6, 18] },
  { version: 3, totalCodewords: 70, ecPerBlock: 15, blocksGroup1: 1, dataPerBlock1: 55, blocksGroup2: 0, dataPerBlock2: 0, alignments: [6, 22] },
  { version: 4, totalCodewords: 100, ecPerBlock: 20, blocksGroup1: 1, dataPerBlock1: 80, blocksGroup2: 0, dataPerBlock2: 0, alignments: [6, 26] },
  { version: 5, totalCodewords: 134, ecPerBlock: 26, blocksGroup1: 1, dataPerBlock1: 108, blocksGroup2: 0, dataPerBlock2: 0, alignments: [6, 30] },
  { version: 6, totalCodewords: 172, ecPerBlock: 18, blocksGroup1: 2, dataPerBlock1: 68, blocksGroup2: 0, dataPerBlock2: 0, alignments: [6, 34] },
  { version: 7, totalCodewords: 196, ecPerBlock: 20, blocksGroup1: 2, dataPerBlock1: 78, blocksGroup2: 0, dataPerBlock2: 0, alignments: [6, 22, 38] },
  { version: 8, totalCodewords: 242, ecPerBlock: 24, blocksGroup1: 2, dataPerBlock1: 97, blocksGroup2: 0, dataPerBlock2: 0, alignments: [6, 24, 42] },
  { version: 9, totalCodewords: 292, ecPerBlock: 30, blocksGroup1: 2, dataPerBlock1: 116, blocksGroup2: 0, dataPerBlock2: 0, alignments: [6, 26, 46] },
  { version: 10, totalCodewords: 346, ecPerBlock: 18, blocksGroup1: 2, dataPerBlock1: 68, blocksGroup2: 2, dataPerBlock2: 69, alignments: [6, 28, 50] },
];

const totalDataCodewords = (spec: VersionSpec): number =>
  spec.blocksGroup1 * spec.dataPerBlock1 + spec.blocksGroup2 * spec.dataPerBlock2;

const pickVersion = (byteLen: number): VersionSpec => {
  for (const spec of VERSION_SPECS) {
    const countBits = spec.version <= 9 ? 8 : 16;
    const capacityBits = totalDataCodewords(spec) * 8;
    if (4 + countBits + byteLen * 8 <= capacityBits) return spec;
  }
  throw new Error(`QR payload too long (${byteLen} bytes; max 271 bytes).`);
};

const encodeDataCodewords = (bytes: Uint8Array, spec: VersionSpec): Uint8Array => {
  const maxDataBytes = totalDataCodewords(spec);
  const bits: number[] = [];
  const pushBits = (value: number, len: number): void => {
    for (let i = len - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };

  // Mode indicator 0100 = Byte mode
  pushBits(0b0100, 4);
  pushBits(bytes.length, spec.version <= 9 ? 8 : 16);
  for (const b of bytes) pushBits(b, 8);

  // Terminator (up to 4 zero bits)
  const capacityBits = maxDataBytes * 8;
  const termLen = Math.min(4, capacityBits - bits.length);
  pushBits(0, termLen);
  while (bits.length % 8 !== 0) bits.push(0);

  const out = new Uint8Array(maxDataBytes);
  const usedBytes = bits.length / 8;
  for (let i = 0; i < usedBytes; i++) {
    let val = 0;
    for (let b = 0; b < 8; b++) val = (val << 1) | bits[i * 8 + b];
    out[i] = val;
  }
  const padBytes = [0xec, 0x11];
  for (let i = usedBytes; i < maxDataBytes; i++) {
    out[i] = padBytes[(i - usedBytes) & 1];
  }
  return out;
};

const interleaveCodewords = (data: Uint8Array, spec: VersionSpec): Uint8Array => {
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;

  for (let i = 0; i < spec.blocksGroup1; i++) {
    const block = data.slice(offset, offset + spec.dataPerBlock1);
    offset += spec.dataPerBlock1;
    dataBlocks.push(block);
    ecBlocks.push(rsComputeRemainder(block, spec.ecPerBlock));
  }
  for (let i = 0; i < spec.blocksGroup2; i++) {
    const block = data.slice(offset, offset + spec.dataPerBlock2);
    offset += spec.dataPerBlock2;
    dataBlocks.push(block);
    ecBlocks.push(rsComputeRemainder(block, spec.ecPerBlock));
  }

  const out = new Uint8Array(spec.totalCodewords);
  let pos = 0;
  const maxDataLen = Math.max(spec.dataPerBlock1, spec.dataPerBlock2);
  for (let col = 0; col < maxDataLen; col++) {
    for (const block of dataBlocks) {
      if (col < block.length) out[pos++] = block[col];
    }
  }
  for (let col = 0; col < spec.ecPerBlock; col++) {
    for (const block of ecBlocks) {
      out[pos++] = block[col];
    }
  }
  return out;
};

const computeFormatBits = (mask: number): number => {
  // Error Correction Level L = 01
  const data = (0b01 << 3) | mask;
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
};

const computeVersionBits = (version: number): number => {
  let rem = version << 12;
  for (let i = 17; i >= 12; i--) {
    if ((rem >>> i) & 1) rem ^= 0x1f25 << (i - 12);
  }
  return (version << 12) | rem;
};

const MASK_FNS: ReadonlyArray<(r: number, c: number) => boolean> = [
  (r, c) => (r + c) % 2 === 0,
  r => r % 2 === 0,
  (_r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

const scoreMatrix = (modules: Uint8Array[], size: number): number => {
  let penalty = 0;

  // Rule 1: adjacent modules in row/col of same color
  for (let r = 0; r < size; r++) {
    let run = 1;
    for (let c = 1; c < size; c++) {
      if (modules[r][c] === modules[r][c - 1]) {
        run++;
        if (run === 5) penalty += 3;
        else if (run > 5) penalty += 1;
      } else {
        run = 1;
      }
    }
  }
  for (let c = 0; c < size; c++) {
    let run = 1;
    for (let r = 1; r < size; r++) {
      if (modules[r][c] === modules[r - 1][c]) {
        run++;
        if (run === 5) penalty += 3;
        else if (run > 5) penalty += 1;
      } else {
        run = 1;
      }
    }
  }

  // Rule 2: 2x2 blocks of same color
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = modules[r][c];
      if (v === modules[r][c + 1] && v === modules[r + 1][c] && v === modules[r + 1][c + 1]) {
        penalty += 3;
      }
    }
  }

  // Rule 4: dark/light balance
  let dark = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) dark += modules[r][c];
  }
  const ratio = (dark * 100) / (size * size);
  penalty += Math.floor(Math.abs(ratio - 50) / 5) * 10;

  return penalty;
};

export interface QrMatrix {
  readonly version: number;
  readonly size: number;
  readonly modules: ReadonlyArray<Uint8Array>;
}

export const encodeQrMatrix = (text: string): QrMatrix => {
  const bytes = new TextEncoder().encode(text);
  const spec = pickVersion(bytes.length);
  const size = spec.version * 4 + 17;

  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));
  const base = Array.from({ length: size }, () => new Uint8Array(size));

  const setFunc = (r: number, c: number, dark: boolean): void => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    isFunc[r][c] = 1;
    base[r][c] = dark ? 1 : 0;
  };

  // Finder patterns + separators
  const placeFinder = (top: number, left: number): void => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || c < 0 || r >= size || c >= size) continue;
        const inBorder = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const dark =
          inBorder &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFunc(r, c, dark);
      }
    }
  };
  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  // Alignment patterns
  for (const ar of spec.alignments) {
    for (const ac of spec.alignments) {
      if (isFunc[ar][ac]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setFunc(ar + dr, ac + dc, dark);
        }
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Dark module + reserve format areas
  setFunc(size - 8, 8, true);
  for (let i = 0; i <= 8; i++) {
    if (!isFunc[8][i]) setFunc(8, i, false);
    if (!isFunc[i][8]) setFunc(i, 8, false);
  }
  for (let i = size - 8; i < size; i++) {
    setFunc(8, i, false);
    setFunc(i, 8, false);
  }

  // Version info blocks (versions >= 7)
  if (spec.version >= 7) {
    const vBits = computeVersionBits(spec.version);
    for (let i = 0; i < 18; i++) {
      const dark = ((vBits >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunc(a, b, dark);
      setFunc(b, a, dark);
    }
  }

  // Place interleaved codewords in zigzag columns
  const codewords = interleaveCodewords(encodeDataCodewords(bytes, spec), spec);
  let bitIdx = 0;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = right - dx;
        if (isFunc[r][c]) continue;
        const byteIndex = bitIdx >>> 3;
        const bitOffset = 7 - (bitIdx & 7);
        base[r][c] = byteIndex < codewords.length ? (codewords[byteIndex] >>> bitOffset) & 1 : 0;
        bitIdx++;
      }
    }
    upward = !upward;
  }

  // Evaluate all 8 masks and pick the lowest penalty score
  let bestModules: Uint8Array[] = [];
  let bestScore = Number.POSITIVE_INFINITY;

  for (let mask = 0; mask < 8; mask++) {
    const candidate = base.map(row => row.slice());
    const fn = MASK_FNS[mask];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isFunc[r][c] && fn(r, c)) {
          candidate[r][c] ^= 1;
        }
      }
    }

    const fmt = computeFormatBits(mask);
    for (let i = 0; i <= 5; i++) candidate[8][i] = (fmt >>> (14 - i)) & 1;
    candidate[8][7] = (fmt >>> 8) & 1;
    candidate[8][8] = (fmt >>> 7) & 1;
    candidate[7][8] = (fmt >>> 6) & 1;
    for (let i = 9; i < 15; i++) candidate[14 - i][8] = (fmt >>> (14 - i)) & 1;

    for (let i = 0; i < 8; i++) candidate[8][size - 1 - i] = (fmt >>> i) & 1;
    for (let i = 0; i < 7; i++) candidate[size - 1 - i][8] = (fmt >>> (14 - i)) & 1;
    candidate[size - 8][8] = 1;

    const score = scoreMatrix(candidate, size);
    if (score < bestScore) {
      bestScore = score;
      bestModules = candidate;
    }
  }

  return { version: spec.version, size, modules: bestModules };
};

/**
 * Render a QR code into compact Unicode half-block rows (`▀`, `▄`, `█`, ` `) with a quiet zone.
 * Uses inverted contrast (white cells as light blocks on dark terminals) so mobile scanners lock on fast.
 */
export const renderQrToTerminal = (text: string, quietZone = 2): string => {
  const { size, modules } = encodeQrMatrix(text);
  const total = size + quietZone * 2;
  const isDark = (r: number, c: number): boolean => {
    const mr = r - quietZone;
    const mc = c - quietZone;
    if (mr < 0 || mc < 0 || mr >= size || mc >= size) return false;
    return modules[mr][mc] === 1;
  };

  const lines: string[] = [];
  for (let r = 0; r < total; r += 2) {
    let line = '';
    for (let c = 0; c < total; c++) {
      // Invert polarity so light background = █/▀/▄ (bright foreground) and dark module = space (dark bg)
      const topLight = !isDark(r, c);
      const bottomLight = r + 1 < total ? !isDark(r + 1, c) : true;
      if (topLight && bottomLight) line += '█';
      else if (topLight) line += '▀';
      else if (bottomLight) line += '▄';
      else line += ' ';
    }
    lines.push(line);
  }
  return lines.join('\n');
};
