/**
 * Vyplo Zero-Dependency ISO/IEC 18004 QR Code SVG Generator (Versions 1–10, Byte Mode, ECC-M)
 * 100% Pure ES Modules (Cloudflare Workers + Node.js 22+ portable).
 * Generates crisp, locally computed SVG QR codes so 2FA secrets NEVER leave the server.
 */

// GF(256) with primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11d)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
}

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEc(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const rem = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    for (let j = 0; j < ecLen - 1; j++) rem[j] = rem[j + 1];
    rem[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j++) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return rem;
}

// Version 1..10 Error Correction Level M tables (ISO/IEC 18004 Table 9)
// [version, totalCodewords, ecPerBlock, blocksG1, dataPerBlockG1, blocksG2, dataPerBlockG2, alignmentCenters]
const VERSION_M = [
  null,
  [1, 26, 10, 1, 16, 0, 0, []],
  [2, 44, 16, 1, 28, 0, 0, [6, 18]],
  [3, 70, 26, 1, 44, 0, 0, [6, 22]],
  [4, 100, 18, 2, 32, 0, 0, [6, 26]],
  [5, 134, 24, 2, 43, 0, 0, [6, 30]],
  [6, 172, 16, 4, 27, 0, 0, [6, 34]],
  [7, 196, 18, 4, 31, 0, 0, [6, 22, 38]],
  [8, 242, 22, 2, 38, 2, 39, [6, 24, 42]],
  [9, 292, 22, 3, 36, 2, 37, [6, 26, 46]],
  [10, 346, 26, 4, 43, 1, 44, [6, 28, 50]],
];

function selectVersionM(byteLen) {
  for (let v = 1; v <= 10; v++) {
    const [, , , b1, d1, b2, d2] = VERSION_M[v];
    const capBytes = b1 * d1 + b2 * d2;
    const countBits = v <= 9 ? 8 : 16;
    const neededBits = 4 + countBits + byteLen * 8;
    if (neededBits <= capBytes * 8) return v;
  }
  throw new Error('QR payload exceeds version 10 capacity');
}

function encodeDataCodewords(bytes, version) {
  const [, , , b1, d1, b2, d2] = VERSION_M[version];
  const totalDataBytes = b1 * d1 + b2 * d2;
  const totalDataBits = totalDataBytes * 8;
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };

  // Mode indicator: Byte = 0100
  pushBits(0b0100, 4);
  pushBits(bytes.length, version <= 9 ? 8 : 16);
  for (let i = 0; i < bytes.length; i++) pushBits(bytes[i], 8);

  // Terminator (up to 4 zero bits)
  const termLen = Math.min(4, totalDataBits - bits.length);
  for (let i = 0; i < termLen; i++) bits.push(0);
  // Pad to byte boundary
  while (bits.length % 8 !== 0) bits.push(0);

  const out = new Uint8Array(totalDataBytes);
  let byteIdx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    out[byteIdx++] = b;
  }
  let padToggle = 0;
  while (byteIdx < totalDataBytes) {
    out[byteIdx++] = padToggle === 0 ? 0xec : 0x11;
    padToggle ^= 1;
  }
  return out;
}

function interleaveBlocks(dataBytes, version) {
  const [, , ecPerBlock, b1, d1, b2, d2] = VERSION_M[version];
  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;

  for (let i = 0; i < b1; i++) {
    const blk = dataBytes.subarray(offset, offset + d1);
    offset += d1;
    dataBlocks.push(blk);
    ecBlocks.push(rsComputeEc(blk, ecPerBlock));
  }
  for (let i = 0; i < b2; i++) {
    const blk = dataBytes.subarray(offset, offset + d2);
    offset += d2;
    dataBlocks.push(blk);
    ecBlocks.push(rsComputeEc(blk, ecPerBlock));
  }

  const maxDataLen = Math.max(d1, d2);
  const res = [];
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) {
      if (i < blk.length) res.push(blk[i]);
    }
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (const ec of ecBlocks) res.push(ec[i]);
  }
  return Uint8Array.from(res);
}

function computeFormatBits(eccLevelBits, maskPattern) {
  const data = (eccLevelBits << 3) | maskPattern;
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function computeVersionBits(version) {
  let rem = version << 12;
  for (let i = 17; i >= 12; i--) {
    if ((rem >>> i) & 1) rem ^= 0x1f25 << (i - 12);
  }
  return (version << 12) | rem;
}

function maskCondition(mask, r, c) {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
}

function scorePenalty(modules, size) {
  let penalty = 0;
  // Rule 1: runs of 5+ same color in rows & cols
  for (let r = 0; r < size; r++) {
    let run = 1;
    for (let c = 1; c < size; c++) {
      if (modules[r * size + c] === modules[r * size + c - 1]) {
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
      if (modules[r * size + c] === modules[(r - 1) * size + c]) {
        run++;
        if (run === 5) penalty += 3;
        else if (run > 5) penalty += 1;
      } else {
        run = 1;
      }
    }
  }
  // Rule 2: 2x2 blocks
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = modules[r * size + c];
      if (
        v === modules[r * size + c + 1] &&
        v === modules[(r + 1) * size + c] &&
        v === modules[(r + 1) * size + c + 1]
      ) {
        penalty += 3;
      }
    }
  }
  // Rule 4: dark ratio balance
  let dark = 0;
  for (let i = 0; i < modules.length; i++) if (modules[i]) dark++;
  const pct = (dark * 100) / modules.length;
  penalty += Math.floor(Math.abs(pct - 50) / 5) * 10;
  return penalty;
}

export function generateQrMatrix(text) {
  const bytes = new TextEncoder().encode(String(text || ''));
  const version = selectVersionM(bytes.length);
  const size = version * 4 + 17;
  const dataCodewords = encodeDataCodewords(bytes, version);
  const allCodewords = interleaveBlocks(dataCodewords, version);

  const modules = new Uint8Array(size * size);
  const isFunc = new Uint8Array(size * size);

  const setFunc = (r, c, dark) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    modules[r * size + c] = dark ? 1 : 0;
    isFunc[r * size + c] = 1;
  };

  // Finder patterns + separators
  const drawFinder = (top, left) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || c < 0 || r >= size || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const dark =
          inOuter &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFunc(r, c, dark);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Alignment patterns (must run BEFORE timing patterns so centers on row/col 6 are not skipped)
  const centers = VERSION_M[version][7];
  for (const r of centers) {
    for (const c of centers) {
      if (isFunc[r * size + c]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setFunc(r + dr, c + dc, dark);
        }
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Reserve format info areas + dark module
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      setFunc(8, i, false);
      setFunc(i, 8, false);
    }
  }
  for (let i = 0; i < 8; i++) {
    setFunc(8, size - 1 - i, false);
  }
  for (let i = 0; i < 7; i++) {
    setFunc(size - 1 - i, 8, false);
  }
  setFunc(size - 8, 8, true); // Dark module

  // Version info (version >= 7)
  if (version >= 7) {
    const vBits = computeVersionBits(version);
    for (let i = 0; i < 18; i++) {
      const bit = Boolean((vBits >>> i) & 1);
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFunc(a, b, bit);
      setFunc(b, a, bit);
    }
  }

  // Place data bits in upward/downward 2-col zigzag
  let bitIdx = 0;
  const totalBits = allCodewords.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      const upward = ((right + 1) & 2) === 0;
      const r = upward ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        if (isFunc[r * size + c]) continue;
        let bit = 0;
        if (bitIdx < totalBits) {
          bit = (allCodewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
          bitIdx++;
        }
        modules[r * size + c] = bit;
      }
    }
  }

  const writeFormat = (mat, mask) => {
    // ECC Level M = 00
    const fBits = computeFormatBits(0b00, mask);
    for (let i = 0; i <= 5; i++) mat[8 * size + i] = (fBits >>> (14 - i)) & 1;
    mat[8 * size + 7] = (fBits >>> 8) & 1;
    mat[8 * size + 8] = (fBits >>> 7) & 1;
    mat[7 * size + 8] = (fBits >>> 6) & 1;
    for (let i = 9; i < 15; i++) mat[(14 - i) * size + 8] = (fBits >>> (14 - i)) & 1;

    for (let i = 0; i < 8; i++) mat[8 * size + (size - 1 - i)] = (fBits >>> i) & 1;
    for (let i = 0; i < 7; i++) mat[(size - 1 - i) * size + 8] = (fBits >>> (14 - i)) & 1;
    mat[(size - 8) * size + 8] = 1;
  };

  // Pick optimal mask pattern (0..7)
  let bestMat = null;
  let bestPenalty = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const candidate = new Uint8Array(modules);
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isFunc[r * size + c] && maskCondition(mask, r, c)) {
          candidate[r * size + c] ^= 1;
        }
      }
    }
    writeFormat(candidate, mask);
    const p = scorePenalty(candidate, size);
    if (p < bestPenalty) {
      bestPenalty = p;
      bestMat = candidate;
    }
  }

  return { size, version, modules: bestMat };
}

export function renderQrSvg(text, { quietZone = 4, darkColor = '#061311', lightColor = '#ffffff' } = {}) {
  const { size, modules } = generateQrMatrix(text);
  const full = size + quietZone * 2;
  const parts = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r * size + c]) {
        parts.push(`M${c + quietZone},${r + quietZone}h1v1h-1z`);
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${full} ${full}" shape-rendering="crispEdges"><rect width="${full}" height="${full}" fill="${lightColor}"/><path d="${parts.join('')}" fill="${darkColor}"/></svg>`;
}

export function renderQrDataUri(text) {
  const svg = renderQrSvg(text);
  const bytes = new TextEncoder().encode(svg);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return `data:image/svg+xml;base64,${btoa(bin)}`;
}
