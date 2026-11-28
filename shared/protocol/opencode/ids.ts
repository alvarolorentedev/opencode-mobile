import { getRandomBytes } from 'expo-crypto';

// Same shape as the server's Identifier.create: 12 hex characters of
// milliseconds × 0x1000 plus a per-millisecond counter, then 14 base62
// characters. The server accepts any "msg_" ID, but keeping its shape makes
// client-created prompts sort like server-created ones.
const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
let lastTimestamp = 0;
let counter = 0;

export function newMessageId(timestamp = Date.now()): string {
  if (timestamp !== lastTimestamp) {
    lastTimestamp = timestamp;
    counter = 0;
  }
  counter += 1;
  const value = BigInt(timestamp) * 0x1000n + BigInt(counter);
  const time = Array.from({ length: 6 }, (_, index) =>
    Number((value >> BigInt(40 - 8 * index)) & 0xffn).toString(16).padStart(2, '0'),
  ).join('');
  const random = Array.from(getRandomBytes(14), (byte) => ALPHABET[byte % 62]).join('');
  return `msg_${time}${random}`;
}
