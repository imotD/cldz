import { randomBytes } from 'node:crypto';
import { formatWibTimestamp } from '../logger.js';

const CROCKFORD_BASE32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function encodeTime(timeMs: number): string {
  if (!Number.isFinite(timeMs) || timeMs < 0) {
    throw new Error(`Timestamp ULID tidak valid: ${timeMs}`);
  }
  let value = Math.floor(timeMs);
  let output = '';
  for (let i = 0; i < 10; i++) {
    const mod = value % 32;
    output = CROCKFORD_BASE32[mod]! + output;
    value = Math.floor(value / 32);
  }
  return output;
}

function encodeRandom(bytes: Uint8Array): string {
  // 10 random bytes = 80 bits -> 16 Crockford Base32 chars (5 bits each)
  let output = '';
  let buffer = 0;
  let bits = 0;

  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      output += CROCKFORD_BASE32[(buffer >>> bits) & 0x1f]!;
    }
  }

  return output;
}

export function generateUlid(nowMs: number = Date.now()): string {
  return encodeTime(nowMs) + encodeRandom(randomBytes(10));
}

export function generateScheduleId(nowMs: number = Date.now()): string {
  return `SCH-${generateUlid(nowMs)}`;
}

export function generateLogId(nowMs: number = Date.now()): string {
  return `LOG-${generateUlid(nowMs)}`;
}

export function formatSheetWib(date: Date = new Date()): string {
  return formatWibTimestamp(date);
}

export function formatTelegramWib(dateOrIso: Date | string): string {
  const date = typeof dateOrIso === 'string' ? new Date(dateOrIso) : dateOrIso;
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Tanggal tidak valid: ${String(dateOrIso)}`);
  }
  const iso = formatWibTimestamp(date);
  // YYYY-MM-DDTHH:mm:ss+07:00 -> YYYY-MM-DD HH:mm WIB
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} WIB`;
}
