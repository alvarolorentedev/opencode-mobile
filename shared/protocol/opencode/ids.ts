import { getRandomBytes } from 'expo-crypto';

// Same shape as the server's Identifier.create: 12 hex characters of
// milliseconds × 0x1000 plus a per-millisecond counter, then 14 base62
// characters. The server accepts any "msg_" ID, but keeping its shape makes
// client-created prompts sort like server-created ones.
const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
let lastTimestamp = 0;
let counter = 0;
let lastSessionTimestamp = 0;
let sessionCounter = 0;

function timeHex(value: bigint) {
  return Array.from({ length: 6 }, (_, index) =>
    Number((value >> BigInt(40 - 8 * index)) & 0xffn).toString(16).padStart(2, '0'),
  ).join('');
}

function randomSuffix() {
  return Array.from(getRandomBytes(14), (byte) => ALPHABET[byte % 62]).join('');
}

export function newMessageId(timestamp = Date.now()): string {
  if (timestamp !== lastTimestamp) {
    lastTimestamp = timestamp;
    counter = 0;
  }
  counter += 1;
  const value = BigInt(timestamp) * 0x1000n + BigInt(counter);
  return `msg_${timeHex(value)}${randomSuffix()}`;
}

/** Same prefix and shape as the server's SessionID.create; the server accepts any `ses_` ID. */
export function newSessionId(timestamp = Date.now()): string {
  if (timestamp !== lastSessionTimestamp) {
    lastSessionTimestamp = timestamp;
    sessionCounter = 0;
  }
  sessionCounter += 1;
  const current = BigInt(timestamp) * 0x1000n + BigInt(sessionCounter);
  return `ses_${timeHex(((1n << 48n) - 1n) ^ current)}${randomSuffix()}`;
}
