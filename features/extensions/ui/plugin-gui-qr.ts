// Minimal QR Code Model 2 byte-mode encoder (EC level L, versions 1-10) used
// only to draw plugin QR icons inside the trusted WebView.
const ALIGN = [
  [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
  [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50],
];
// [ecPerBlock, ...dataCodewordsPerBlock]
const BLOCKS: readonly (readonly number[])[] = [
  [], [7, 19], [10, 34], [15, 55], [20, 80], [26, 108],
  [18, 68, 68], [20, 78, 78], [24, 97, 97], [30, 116, 116], [18, 68, 68, 69, 69],
];
const BYTE_CAPACITY = [0, 17, 32, 53, 78, 106, 134, 154, 192, 230, 271];

function gfMul(a: number, b: number) {
  let result = 0;
  for (let i = 7; i >= 0; i -= 1) {
    result = (result << 1) ^ ((result >> 7) * 0x11d);
    if ((b >> i) & 1) result ^= a;
  }
  return result;
}

function rsGenerator(degree: number) {
  let poly = [1];
  for (let i = 0; i < degree; i += 1) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= gfMul(poly[j], 1 << i);
      next[j + 1] ^= gfMul(poly[j], 1);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data: number[], degree: number) {
  const gen = rsGenerator(degree);
  const buffer = new Array(degree).fill(0);
  for (const value of data) {
    const factor = value ^ buffer[0];
    buffer.shift();
    buffer.push(0);
    for (let i = 0; i < degree; i += 1) buffer[i] ^= gfMul(gen[i + 1], factor);
  }
  return buffer;
}

function buildCodewords(bytes: number[], version: number) {
  const capacity = BYTE_CAPACITY[version];
  const bits: number[] = [];
  const push = (value: number, count: number) => { for (let i = count - 1; i >= 0; i -= 1) bits.push((value >> i) & 1); };
  push(0b0100, 4);
  push(bytes.length, version <= 9 ? 8 : 16);
  for (const byte of bytes) push(byte, 8);
  const dataCapacity = BLOCKS[version].slice(1).reduce((sum, value) => sum + value, 0);
  const maxBits = dataCapacity * 8;
  for (let i = 0; i < 4 && bits.length < maxBits; i += 1) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((value, bit) => (value << 1) | bit, 0));
  for (let pad = 0xec; data.length < dataCapacity; pad ^= 0xec ^ 0x11) data.push(pad);
  const [ecLength, ...sizes] = BLOCKS[version];
  const blocks: { data: number[]; ec: number[] }[] = [];
  let offset = 0;
  for (const size of sizes) {
    const block = data.slice(offset, offset + size);
    offset += size;
    blocks.push({ data: block, ec: rsRemainder(block, ecLength) });
  }
  const output: number[] = [];
  for (let i = 0; i < Math.max(...sizes); i += 1) for (const block of blocks) if (i < block.data.length) output.push(block.data[i]);
  for (let i = 0; i < ecLength; i += 1) for (const block of blocks) output.push(block.ec[i]);
  void capacity;
  return output;
}

export function qrMatrix(text: string): boolean[][] | null {
  const bytes = Array.from(new TextEncoder().encode(text));
  let version = 1;
  while (version <= 10 && bytes.length > BYTE_CAPACITY[version]) version += 1;
  if (version > 10) return null;
  const size = 17 + 4 * version;
  const modules = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const func = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const set = (x: number, y: number, dark: boolean) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    modules[y][x] = dark;
    func[y][x] = true;
  };
  const finder = (cx: number, cy: number) => {
    for (let dy = -1; dy <= 7; dy += 1) for (let dx = -1; dx <= 7; dx += 1) {
      const x = cx + dx, y = cy + dy;
      const dark = dx >= 0 && dx <= 6 && dy >= 0 && dy <= 6 && (
        dx === 0 || dx === 6 || dy === 0 || dy === 6 || (dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4)
      );
      set(x, y, dark);
    }
  };
  finder(0, 0);
  finder(size - 7, 0);
  finder(0, size - 7);
  for (let i = 8; i < size - 8; i += 1) { set(i, 6, i % 2 === 0); set(6, i, i % 2 === 0); }
  const positions = ALIGN[version];
  for (let i = 0; i < positions.length; i += 1) for (let j = 0; j < positions.length; j += 1) {
    const x = positions[i], y = positions[j];
    if ((i === 0 && j === 0) || (i === 0 && j === positions.length - 1) || (i === positions.length - 1 && j === 0)) continue;
    for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) {
      set(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  }
  // Reserve format areas and the fixed dark module.
  for (let i = 0; i <= 8; i += 1) {
    if (i !== 6) { set(i, 8, false); set(8, i, false); }
  }
  for (let i = 0; i < 8; i += 1) { set(size - 1 - i, 8, false); set(8, size - 1 - i, false); }
  set(8, size - 8, true);
  if (version >= 7) {
    let rem = version << 12;
    for (let i = 17; i >= 12; i -= 1) if ((rem >> i) & 1) rem ^= 0x1f25 << (i - 12);
    const info = (version << 12) | rem;
    for (let i = 0; i < 18; i += 1) {
      const bit = ((info >> i) & 1) === 1;
      const a = Math.floor(i / 3), b = size - 11 + (i % 3);
      set(a, b, bit);
      set(b, a, bit);
    }
  }
  // Mask 0: (row + column) % 2 === 0
  const mask = 0;
  const codewords = buildCodewords(bytes, version);
  let bitIndex = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right -= 1;
    for (let vert = 0; vert < size; vert += 1) {
      for (let j = 0; j < 2; j += 1) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (func[y][x]) continue;
        let dark = false;
        if (bitIndex < codewords.length * 8) dark = ((codewords[bitIndex >> 3] >> (7 - (bitIndex & 7))) & 1) === 1;
        bitIndex += 1;
        if ((x + y) % 2 === 0) dark = !dark;
        modules[y][x] = dark;
      }
    }
  }
  // Format info: EC level L (01), mask 0.
  const data = (1 << 3) | mask;
  let rem = data << 10;
  for (let i = 14; i >= 10; i -= 1) if ((rem >> i) & 1) rem ^= 0x537 << (i - 10);
  const format = ((data << 10) | rem) ^ 0x5412;
  const bit = (i: number) => ((format >> i) & 1) === 1;
  for (let i = 0; i <= 5; i += 1) set(8, i, bit(i));
  set(8, 7, bit(6));
  set(8, 8, bit(7));
  set(7, 8, bit(8));
  for (let i = 9; i <= 14; i += 1) set(14 - i, 8, bit(i));
  for (let i = 0; i <= 7; i += 1) set(size - 1 - i, 8, bit(i));
  for (let i = 8; i <= 14; i += 1) set(8, size - 15 + i, bit(i));
  set(8, size - 8, true);
  return modules;
}

export function qrIconSvg(text: string): string | null {
  const matrix = qrMatrix(text);
  if (!matrix) return null;
  const quiet = 4;
  const size = matrix.length + quiet * 2;
  let path = '';
  for (let y = 0; y < matrix.length; y += 1) for (let x = 0; x < matrix.length; x += 1) {
    if (matrix[y][x]) path += `M${x + quiet} ${y + quiet}h1v1h-1z`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="100%" height="100%" shape-rendering="crispEdges"><path fill="currentColor" d="${path}"/></svg>`;
}
