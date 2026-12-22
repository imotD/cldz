import { formatSheetWib, formatTelegramWib } from '../google/format.js';

const SCHEDULE_INPUT_REGEX = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/;
const DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

export type ParsedScheduleResult =
  | {
      ok: true;
      date: Date;
      sheetIso: string;
      telegramLabel: string;
    }
  | {
      ok: false;
      error: string;
    };

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

export function parseDateOnlyInput(input: string): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = input.trim();
  const match = DATE_ONLY_REGEX.exec(trimmed);
  if (!match) {
    return {
      ok: false,
      error: 'Format tanggal harus YYYY-MM-DD (contoh: 2026-12-22).',
    };
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!isValidCalendarDate(year, month, day)) {
    return {
      ok: false,
      error: `Tanggal "${trimmed}" tidak valid.`,
    };
  }
  return { ok: true, value: trimmed };
}

export function parseScheduleInputWib(
  input: string,
  now: Date = new Date(),
): ParsedScheduleResult {
  const trimmed = input.trim();
  const match = SCHEDULE_INPUT_REGEX.exec(trimmed);
  if (!match) {
    return {
      ok: false,
      error: 'Format jadwal harus YYYY-MM-DD HH:mm WIB (contoh: 2026-12-22 19:00).',
    };
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);

  if (!isValidCalendarDate(year, month, day)) {
    return {
      ok: false,
      error: `Tanggal "${match[1]}-${match[2]}-${match[3]}" tidak valid.`,
    };
  }
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return {
      ok: false,
      error: `Jam "${match[4]}:${match[5]}" tidak valid (gunakan 00:00–23:59).`,
    };
  }

  const isoWib = `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:00+07:00`;
  const parsed = new Date(isoWib);
  if (Number.isNaN(parsed.getTime())) {
    return {
      ok: false,
      error: 'Waktu jadwal gagal diparse.',
    };
  }

  if (parsed.getTime() <= now.getTime()) {
    return {
      ok: false,
      error: 'Waktu jadwal harus lebih besar dari waktu sekarang (WIB).',
    };
  }

  return {
    ok: true,
    date: parsed,
    sheetIso: formatSheetWib(parsed),
    telegramLabel: formatTelegramWib(parsed),
  };
}

export function getWibDateString(dateOrIso: Date | string): string | null {
  const date = typeof dateOrIso === 'string' ? new Date(dateOrIso.trim()) : dateOrIso;
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return formatSheetWib(date).slice(0, 10);
}

export function isSameScheduleTime(scheduledAtIso: string, runAt: Date): boolean {
  const trimmed = scheduledAtIso.trim();
  if (!trimmed) {
    return false;
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return false;
  }
  // Toleransi <1 detik karena format ISO di Sheets dibulatkan ke detik
  return Math.abs(parsed.getTime() - runAt.getTime()) < 1000;
}

export function isJobMissed(
  runAt: Date,
  now: Date,
  lateToleranceMinutes: number,
): boolean {
  return now.getTime() - runAt.getTime() > lateToleranceMinutes * 60_000;
}
